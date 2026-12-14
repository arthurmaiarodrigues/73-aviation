-- =====================================================================
-- v53 — Cada item da nota com a sua divisão (14/12/2026)
--
-- Pedido do Arthur: "ter como dividir 1 item por cota e outro item por
-- hora voada". Cada item de `despesas.itens` pode trazer `criterio`:
--   "IGUAL"     → pela cota dos sócios ativos na data da despesa;
--   "POR_HORAS" → pelas horas voadas no período da despesa
--                 (periodo_inicio/periodo_fim; em branco = mês da despesa).
-- Item com voo (`voo_id`, v47) continua indo para quem estava no voo — o voo
-- manda sobre o critério do item. Item sem nada segue o critério da despesa,
-- como antes. Desconto da nota cai em cada item na proporção (igual ao v47).
--
-- Também: as despesas que têm ALGUM item por horas passam a ser recalculadas
-- quando entra ou muda um voo no período (antes só as POR_HORAS inteiras).
--
-- Rodar no SQL Editor antes do deploy. Idempotente.
-- =====================================================================

-- ------------------------------------------------ 1. a despesa usa horas?
create or replace function usa_horas(p_criterio criterio_rateio, p_itens jsonb) returns boolean
  language sql immutable as
$$
  select p_criterio = 'POR_HORAS'
      or coalesce(p_itens, '[]'::jsonb) @> '[{"criterio": "POR_HORAS"}]'::jsonb
$$;

-- ------------------------------------- 2. itens com divisão própria (sem voo)
create or replace function itens_por_criterio(p_despesa uuid)
  returns table (criterio text, valor numeric)
  language sql stable security definer set search_path = public as
$$
  select i->>'criterio',
         round((i->>'valor')::numeric
               * case when coalesce(d.desconto, 0) > 0 and d.valor + d.desconto > 0
                      then d.valor / (d.valor + d.desconto) else 1 end, 2)
  from despesas d
  cross join lateral jsonb_array_elements(coalesce(d.itens, '[]'::jsonb)) i
  where d.id = p_despesa
    and i->>'criterio' in ('IGUAL', 'POR_HORAS')
    and jsonb_typeof(i->'valor') = 'number'
    -- item com voo válido é do voo (itens_de_voo), não entra aqui
    and not (coalesce(i->>'voo_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             and exists (select 1 from voos x where x.id = (i->>'voo_id')::uuid and x.aeronave_id = d.aeronave_id and x.deleted_at is null))
$$;

-- --------------------------------- 3. a despesa "pelo voo" leva só o resto
-- (sem isto, item por cota + despesa inteira pelo voo contaria duas vezes)
create or replace function itens_de_voo(p_despesa uuid)
  returns table (voo_id uuid, valor numeric)
  language sql stable security definer set search_path = public as
$$
  select (i->>'voo_id')::uuid,
         round((i->>'valor')::numeric
               * case when coalesce(d.desconto, 0) > 0 and d.valor + d.desconto > 0
                      then d.valor / (d.valor + d.desconto) else 1 end, 2)
  from despesas d
  cross join lateral jsonb_array_elements(coalesce(d.itens, '[]'::jsonb)) i
  where d.id = p_despesa
    and coalesce(i->>'voo_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and jsonb_typeof(i->'valor') = 'number'
    and exists (select 1 from voos x where x.id = (i->>'voo_id')::uuid and x.aeronave_id = d.aeronave_id and x.deleted_at is null)
  union all
  -- a despesa inteira pelo voo (quando nenhum item aponta voo), menos os itens com divisão própria
  select d.voo_id, greatest(0, d.valor - coalesce((select sum(c.valor) from itens_por_criterio(d.id) c), 0))
  from despesas d
  where d.id = p_despesa and d.rateio_pelo_voo and d.voo_id is not null
    and not exists (select 1 from jsonb_array_elements(coalesce(d.itens, '[]'::jsonb)) i where coalesce(i->>'voo_id', '') <> '')
    and exists (select 1 from voos x where x.id = d.voo_id and x.aeronave_id = d.aeronave_id and x.deleted_at is null)
$$;

revoke execute on function itens_de_voo(uuid) from public, anon, authenticated;
revoke execute on function itens_por_criterio(uuid) from public, anon, authenticated;
grant execute on function itens_de_voo(uuid), itens_por_criterio(uuid) to service_role;
grant execute on function usa_horas(criterio_rateio, jsonb) to authenticated, service_role;

-- ------------------------------------------------------- 4. calcular_rateio
-- Igual ao v50, com o ramo comum reescrito: o valor é separado em
-- voos (itens de voo) + cota (itens por cota) + horas (itens por horas) +
-- resto (segue o critério da despesa), e cada parte é somada no rateio.
create or replace function calcular_rateio(p_despesa uuid) returns void
  language plpgsql security definer set search_path = public as
$$
declare
  d despesas%rowtype;
  v_total numeric(7,4);
  v_soma numeric(14,2);
  v_maior uuid;
  v_ant date;
  v_data date;
  v_bruto numeric(14,2) := 0;
  v_fator numeric := 1;
  v_voos numeric(14,2) := 0;
  v_igual numeric(14,2) := 0;
  v_horas numeric(14,2) := 0;
  v_resto numeric(14,2);
  v_ini date;
  v_fim date;
  v_th numeric;
begin
  select * into d from despesas where id = p_despesa;
  if not found or d.deleted_at is not null then return; end if;

  -- Aguardando conferência (lançamentos antigos do piloto): sem rateio.
  if d.status = 'PENDENTE' then
    delete from rateios where despesa_id = p_despesa;
    return;
  end if;

  -- Pago pelo fundo de reserva: não é de ninguém (schema_v3).
  if d.pago_pelo_fundo then
    delete from rateios where despesa_id = p_despesa;
    update despesas set status = 'RATEADA' where id = p_despesa;
    return;
  end if;

  if d.criterio = 'MANUAL' then
    select coalesce(sum(percentual), 0) into v_total from rateios where despesa_id = p_despesa;
    if round(v_total, 2) <> 100 then
      raise exception 'Rateio manual soma % por cento; precisa somar 100.', v_total;
    end if;
    update rateios set valor = round(d.valor * percentual / 100, 2) where despesa_id = p_despesa;

  elsif d.tanque = 'COMPRA' then
    -- Compra do tanque: pelos litros retirados desde a compra anterior (schema_v9).
    delete from rateios where despesa_id = p_despesa;
    v_ant := compra_anterior(p_despesa);
    select m.data into v_data from tanque_movimentos m where m.despesa_id = p_despesa;
    insert into rateios (despesa_id, socio_id, percentual, valor, litros_base)
    select p_despesa, l.socio_id,
           round(100 * l.litros / t.total, 4),
           round(d.valor * l.litros / t.total, 2),
           l.litros
    from litros_tanque_por_socio(d.aeronave_id, v_ant, coalesce(v_data, d.data)) l
    cross join (select sum(litros) as total from litros_tanque_por_socio(d.aeronave_id, v_ant, coalesce(v_data, d.data))) t
    where t.total > 0 and l.litros > 0;
    -- primeira compra (estoque inicial): igual
    if not exists (select 1 from rateios where despesa_id = p_despesa) then
      insert into rateios (despesa_id, socio_id, percentual, valor)
      select p_despesa, s.socio_id, round(100 * s.cota / t.total, 4), round(d.valor * s.cota / t.total, 2)
      from socios_ativos_em(d.data) s
      cross join (select sum(cota) as total from socios_ativos_em(d.data)) t;
    end if;

  else
    delete from rateios where despesa_id = p_despesa;

    -- As partes com destino próprio: voos, itens por cota, itens por horas.
    -- Se passam do valor da nota, todas caem na mesma proporção (v50).
    select coalesce(sum(valor), 0) into v_bruto from itens_de_voo(p_despesa);
    select coalesce(sum(valor) filter (where criterio = 'IGUAL'), 0),
           coalesce(sum(valor) filter (where criterio = 'POR_HORAS'), 0)
      into v_igual, v_horas
    from itens_por_criterio(p_despesa);
    if v_bruto + v_igual + v_horas > d.valor and v_bruto + v_igual + v_horas > 0 then
      v_fator := d.valor / (v_bruto + v_igual + v_horas);
    end if;
    v_voos := round(v_bruto * v_fator, 2);
    v_igual := round(v_igual * v_fator, 2);
    v_horas := round(v_horas * v_fator, 2);
    v_resto := greatest(0, d.valor - v_voos - v_igual - v_horas);

    -- O resto segue o critério da despesa.
    if v_resto > 0 then
      if d.criterio = 'DIRETO' and d.socio_direto_id is not null then
        insert into rateios (despesa_id, socio_id, percentual, valor)
        values (p_despesa, d.socio_direto_id, 0, v_resto);
      elsif d.criterio = 'POR_HORAS' then
        v_horas := v_horas + v_resto;
      else
        v_igual := v_igual + v_resto;
      end if;
    end if;

    -- Por horas voadas no período (sem nenhuma hora: vai pela cota).
    if v_horas > 0 then
      v_ini := coalesce(d.periodo_inicio, date_trunc('month', d.data)::date);
      v_fim := coalesce(d.periodo_fim, (date_trunc('month', d.data) + interval '1 month - 1 day')::date);
      select sum(h.horas) into v_th from horas_por_socio(d.aeronave_id, v_ini, v_fim) h;
      if coalesce(v_th, 0) > 0 then
        insert into rateios (despesa_id, socio_id, percentual, valor, horas_base)
        select p_despesa, h.socio_id, 0, round(v_horas * h.horas / v_th, 2), h.horas
        from horas_por_socio(d.aeronave_id, v_ini, v_fim) h
        where h.horas > 0
        on conflict (despesa_id, socio_id) do update
          set valor = rateios.valor + excluded.valor,
              horas_base = coalesce(rateios.horas_base, excluded.horas_base);
      else
        v_igual := v_igual + v_horas;
      end if;
    end if;

    -- Pela cota dos sócios ativos na data.
    if v_igual > 0 then
      insert into rateios (despesa_id, socio_id, percentual, valor)
      select p_despesa, s.socio_id, 0, round(v_igual * s.cota / t.total, 2)
      from socios_ativos_em(d.data) s
      cross join (select sum(cota) as total from socios_ativos_em(d.data)) t
      where t.total > 0
      on conflict (despesa_id, socio_id) do update set valor = rateios.valor + excluded.valor;
    end if;

    -- Cada item de voo vai para quem estava no voo, em frações exatas (partes_do_voo).
    if v_voos > 0 then
      insert into rateios (despesa_id, socio_id, percentual, valor)
      select p_despesa, p.socio_id, 0, round(p.valor, 2)
      from (
        select pv.socio_id, sum(it.valor * v_fator * pv.fracao) as valor
        from itens_de_voo(p_despesa) it
        cross join lateral partes_do_voo(it.voo_id) pv
        group by pv.socio_id
      ) p
      where p.valor > 0
      on conflict (despesa_id, socio_id) do update set valor = rateios.valor + excluded.valor;
    end if;
  end if;

  -- Fecha os centavos na maior parte.
  select coalesce(sum(valor), 0) into v_soma from rateios where despesa_id = p_despesa;
  if v_soma <> d.valor then
    select socio_id into v_maior from rateios where despesa_id = p_despesa order by valor desc, socio_id limit 1;
    update rateios set valor = valor + (d.valor - v_soma) where despesa_id = p_despesa and socio_id = v_maior;
  end if;

  -- percentual = a parte de cada um no total (depois do acerto dos centavos)
  if d.criterio <> 'MANUAL' and coalesce(d.tanque::text, '') <> 'COMPRA' and d.valor > 0 then
    update rateios set percentual = least(100, greatest(0, round(100 * valor / d.valor, 4)))
    where despesa_id = p_despesa;
  end if;

  update despesas set status = 'RATEADA' where id = p_despesa and status <> 'PENDENTE';
end $$;

-- ------------------------------ 5. voo novo ou mudado: recalcula quem usa horas
create or replace function voos_recalcular_rateios() returns trigger
  language plpgsql security definer set search_path = public as
$$
declare r record; v_data date; v_aeronave uuid; v_datas date[];
begin
  v_data := coalesce(new.data, old.data);
  v_aeronave := coalesce(new.aeronave_id, old.aeronave_id);
  v_datas := array[v_data];
  if tg_op = 'UPDATE' and old.data <> new.data then
    v_datas := v_datas || old.data;
  end if;
  for r in
    select id from despesas
    where aeronave_id = v_aeronave and deleted_at is null and usa_horas(criterio, itens)
      and exists (select 1 from unnest(v_datas) x
                  where x between coalesce(periodo_inicio, date_trunc('month', data)::date)
                              and coalesce(periodo_fim, (date_trunc('month', data) + interval '1 month - 1 day')::date))
      and not mes_fechado(aeronave_id, data)
  loop
    perform calcular_rateio(r.id);
  end loop;
  perform recalcular_despesas_do_voo(coalesce(new.id, old.id));
  perform provisionar_fundo_reserva(v_aeronave, date_trunc('month', v_data)::date);
  if tg_op = 'UPDATE' and old.data <> new.data then
    perform provisionar_fundo_reserva(v_aeronave, date_trunc('month', old.data)::date);
  end if;
  return null;
end $$;

create or replace function definir_divisao_voo(p_voo uuid, p_partes jsonb) returns void
  language plpgsql security definer set search_path = public as
$$
declare v voos%rowtype;
begin
  select * into v from voos where id = p_voo and deleted_at is null;
  if not found then raise exception 'Voo não encontrado.'; end if;
  if not (sou_admin() or v.autor_id = auth.uid()) then
    raise exception 'Só o administrador ou quem lançou o voo divide as horas.';
  end if;
  if mes_fechado(v.aeronave_id, v.data) then
    raise exception 'O mês do voo está fechado.';
  end if;

  delete from voo_socios where voo_id = p_voo;

  if p_partes is not null and jsonb_array_length(p_partes) > 0 then
    insert into voo_socios (voo_id, socio_id, horas)
    select p_voo, nullif(x->>'socio_id', '')::uuid, round((x->>'horas')::numeric, 1)
    from jsonb_array_elements(p_partes) x
    where (x->>'horas')::numeric >= 0.05;
  end if;

  -- as despesas que usam horas no período e o fundo do mês mudam de proporção
  -- (as despesas e retiradas ligadas ao voo se refazem pelo gatilho de voo_socios)
  perform provisionar_fundo_reserva(v.aeronave_id, date_trunc('month', v.data)::date);
  perform calcular_rateio(d.id)
  from despesas d
  where d.aeronave_id = v.aeronave_id and d.deleted_at is null and usa_horas(d.criterio, d.itens)
    and v.data between coalesce(d.periodo_inicio, date_trunc('month', d.data)::date)
                   and coalesce(d.periodo_fim, (date_trunc('month', d.data) + interval '1 month - 1 day')::date)
    and not mes_fechado(d.aeronave_id, d.data);
end $$;

create or replace function dividir_voos_da_manutencao(p_manutencao uuid) returns integer
  language plpgsql security definer set search_path = public as
$$
declare
  v_aeronave uuid;
  v_pesos jsonb;
  r record;
  n integer := 0;
begin
  select aeronave_id into v_aeronave from manutencoes where id = p_manutencao and deleted_at is null;
  if not found then return 0; end if;

  select jsonb_agg(jsonb_build_object('socio_id', h.socio_id, 'horas', h.horas) order by h.socio_id)
    into v_pesos
  from horas_do_ciclo(p_manutencao) h;
  if v_pesos is null then return 0; end if;   -- ciclo sem horas: fica como estava

  for r in
    select v.id, v.data from voos v
    where v.id in (select voos_da_manutencao(p_manutencao))
      and not mes_fechado(v.aeronave_id, v.data)
  loop
    -- já está igual? não mexe (evita recálculo à toa)
    if coalesce((select jsonb_agg(jsonb_build_object('socio_id', d.socio_id, 'horas', d.horas) order by d.socio_id)
                 from voo_socios d where d.voo_id = r.id), '[]'::jsonb) = v_pesos then
      continue;
    end if;

    delete from voo_socios where voo_id = r.id;
    insert into voo_socios (voo_id, socio_id, horas)
    select r.id, (x->>'socio_id')::uuid, (x->>'horas')::numeric
    from jsonb_array_elements(v_pesos) x;

    -- o mesmo que definir_divisao_voo faz depois de gravar
    perform provisionar_fundo_reserva(v_aeronave, date_trunc('month', r.data)::date);
    perform calcular_rateio(d.id)
    from despesas d
    where d.aeronave_id = v_aeronave and d.deleted_at is null and usa_horas(d.criterio, d.itens)
      and r.data between coalesce(d.periodo_inicio, date_trunc('month', d.data)::date)
                     and coalesce(d.periodo_fim, (date_trunc('month', d.data) + interval '1 month - 1 day')::date)
      and not mes_fechado(d.aeronave_id, d.data);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function dividir_voos_da_manutencao(uuid) from public, anon, authenticated;
grant execute on function dividir_voos_da_manutencao(uuid) to service_role;

notify pgrst, 'reload schema';
