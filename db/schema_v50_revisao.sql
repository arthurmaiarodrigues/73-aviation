-- =====================================================================
-- schema_v50_revisao.sql — revisão do app (01/12/2026)
--
-- Correções que saíram da revisão geral (falhas A, B e C da lista
-- aprovada pelo Arthur em 01/12/2026). Idempotente: pode rodar de novo.
--
--  1. Fuso: o banco passa a pensar em America/Bahia (current_date às 22 h
--     era o dia seguinte — reserva "no passado", mês fechado antes da hora).
--  2. Mês fechado deixa passar a marca de reembolso pago ao piloto.
--  3. Horas do voo: o relógio (decolagem → pouso) só vale para voo de um
--     trecho só; com escala ou volta noutro dia, valem as pernas ou o horímetro.
--  4. Mudar a data de um voo recalcula também o período antigo.
--  5. Fundo de reserva: sem valor vigente no mês = zero (não o da aeronave).
--  6. Rateio manual: só o admin ou quem lançou; acompanha a mudança de valor.
--  7. Itens de voo que passam do valor da nota são reduzidos na proporção.
--  8. Permissões: funções internas fora do alcance de quem não fez login,
--     reserva só pelas funções da agenda, piloto não conclui manutenção por
--     fora, espectador não grava, login desativado não age como sócio.
--  9. Aviso de reserva sem voo marcado ANTES de sair (não sai em dobro).
-- =====================================================================

-- ---------------------------------------------------------------- 1. fuso
do $$
declare r text;
begin
  begin
    execute 'alter database postgres set timezone to ''America/Bahia''';
  exception when others then raise notice 'fuso do banco não mudou: %', sqlerrm;
  end;
  foreach r in array array['authenticated', 'anon', 'service_role', 'authenticator'] loop
    begin
      execute format('alter role %I set timezone to ''America/Bahia''', r);
    exception when others then raise notice 'fuso do papel % não mudou: %', r, sqlerrm;
    end;
  end loop;
end $$;

-- ------------------------------------------- 2. mês fechado × reembolso pago
-- Marcar que o sócio pagou o piloto não mexe em valor nem rateio: passa
-- mesmo com o mês da despesa fechado (antes dava erro e desfazia a marca).
create or replace function barrar_mes_fechado() returns trigger
  language plpgsql as
$$
declare v_aeronave uuid; v_data date;
begin
  if tg_table_name = 'despesas' and tg_op = 'UPDATE'
     and (to_jsonb(new) - array['reembolsado_em', 'reembolsado_por', 'updated_at'])
       = (to_jsonb(old) - array['reembolsado_em', 'reembolsado_por', 'updated_at']) then
    return new;
  end if;
  if tg_table_name = 'aportes' then
    v_aeronave := (select id from aeronaves where ativo order by created_at limit 1);
  else
    v_aeronave := coalesce(new.aeronave_id, old.aeronave_id);
  end if;
  v_data := coalesce(new.data, old.data);
  if mes_fechado(v_aeronave, v_data) then
    raise exception 'O mês de % está fechado. Peça ao administrador para reabrir.', to_char(v_data, 'MM/YYYY');
  end if;
  if tg_op = 'UPDATE' and old.data <> new.data and mes_fechado(v_aeronave, old.data) then
    raise exception 'O mês de % está fechado. Peça ao administrador para reabrir.', to_char(old.data, 'MM/YYYY');
  end if;
  return new;
end $$;

-- ------------------------------------------------------ 3. horas do voo
-- Decolagem → pouso só mede voo de UM trecho no mesmo dia. Com escala, ou
-- ida e volta num lançamento só, o relógio conta o tempo parado no destino
-- (e "dá a volta" quando a volta é noutro dia): aí valem as pernas, senão o
-- horímetro. Escala sem perna nem horímetro: o relógio, como antes.
create or replace function voos_horas() returns trigger
  language plpgsql as
$$
declare v_um_trecho boolean;
begin
  if array_length(new.pernas_decolagem, 1) is not null then
    new.hora_decolagem := new.pernas_decolagem[1];
  end if;
  -- O pouso final só sai das pernas quando TODAS pousaram: no meio da viagem
  -- (pouso numa escala) o voo continua em aberto — é por hora_pouso nula que
  -- o app reconhece o voo em aberto.
  if array_length(new.pernas_pouso, 1) is not null
     and array_length(new.pernas_pouso, 1) = coalesce(array_length(new.escalas, 1), 0) + 1
     and array_position(new.pernas_pouso, null) is null then
    new.hora_pouso := new.pernas_pouso[array_length(new.pernas_pouso, 1)];
  end if;
  v_um_trecho := coalesce(array_length(new.escalas, 1), 0) = 0
                 and (new.data_volta is null or new.data_volta = new.data);
  new.horas := coalesce(
    tempo_das_pernas(new.pernas_decolagem, new.pernas_pouso),
    case when v_um_trecho then tempo_de_voo(new.hora_decolagem, new.hora_pouso) end,
    new.horimetro_final - new.horimetro_inicial,
    new.horas_informadas,
    case when new.data_volta is null or new.data_volta = new.data then tempo_de_voo(new.hora_decolagem, new.hora_pouso) end,
    0
  );
  return new;
end $$;

-- Dispara em qualquer alteração (antes só em algumas colunas: mexer nas
-- escalas ou na data da volta não recalculava).
drop trigger if exists voos_horas on voos;
create trigger voos_horas before insert or update on voos
  for each row execute function voos_horas();

-- ------------------------------------- 4. voo que muda de data (rateio)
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
    where aeronave_id = v_aeronave and deleted_at is null and criterio = 'POR_HORAS'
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

-- ------------------------------------------------------ 5. fundo de reserva
-- O fundo foi zerado até aqui (v25). Sem vigência para o mês, o valor é
-- zero — antes caía no valor da aeronave, e o primeiro valor decidido
-- passaria a cobrar os meses abertos anteriores a ele.
create or replace function valor_fundo_em(p_aeronave uuid, p_data date) returns numeric
  language sql stable as
$$
  select coalesce(
    (select valor_por_hora from fundo_reserva_valores
      where aeronave_id = p_aeronave and vigente_desde <= p_data
      order by vigente_desde desc limit 1),
    0)
$$;

-- ---------------------------------------------------- 6. rateio manual
create or replace function definir_rateio_manual(p_despesa uuid, p_percentuais jsonb) returns void
  language plpgsql security definer set search_path = public as
$$
declare v_soma numeric; d despesas%rowtype;
begin
  if not ve_valores() then raise exception 'Sem acesso.'; end if;
  select * into d from despesas where id = p_despesa and deleted_at is null;
  if not found then raise exception 'Despesa não encontrada.'; end if;
  if not (sou_admin() or d.autor_id = auth.uid()) then
    raise exception 'Só o administrador ou quem lançou a despesa muda a divisão.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_percentuais) e
             where (e->>'percentual')::numeric > 0
               and (e->>'socio_id')::uuid not in (select socio_id from socios_ativos_em(d.data))) then
    raise exception 'Só entram na divisão os sócios da sociedade na data da despesa.';
  end if;
  select coalesce(sum((e->>'percentual')::numeric), 0) into v_soma from jsonb_array_elements(p_percentuais) e;
  if round(v_soma, 2) <> 100 then
    raise exception 'Rateio manual soma % por cento; precisa somar 100.', v_soma;
  end if;
  update despesas set criterio = 'MANUAL' where id = p_despesa and criterio <> 'MANUAL';
  delete from rateios where despesa_id = p_despesa;
  insert into rateios (despesa_id, socio_id, percentual, valor)
  select p_despesa, (e->>'socio_id')::uuid, (e->>'percentual')::numeric, 0
  from jsonb_array_elements(p_percentuais) e
  where (e->>'percentual')::numeric > 0;
  perform calcular_rateio(p_despesa);
end $$;

-- Rateio manual acompanha a mudança de valor (antes ficava com o valor velho).
create or replace function despesas_ratear() returns trigger
  language plpgsql as
$$
begin
  if new.deleted_at is not null then
    delete from rateios where despesa_id = new.id;
    return new;
  end if;
  if new.criterio <> 'MANUAL' or exists (select 1 from rateios where despesa_id = new.id) then
    perform calcular_rateio(new.id);
  end if;
  return new;
end $$;

-- ------------------------------------------- 7. itens de voo > valor da nota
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
  v_resto numeric(14,2);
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

    -- Itens ligados a um voo (itens_de_voo); o resto segue o critério.
    -- Itens que somam mais que a nota são reduzidos na proporção (v50).
    select coalesce(sum(valor), 0) into v_bruto from itens_de_voo(p_despesa);
    if v_bruto > d.valor and v_bruto > 0 then
      v_fator := d.valor / v_bruto;
      v_voos := d.valor;
    else
      v_voos := v_bruto;
    end if;
    v_resto := d.valor - v_voos;

    if v_resto > 0 then
      if d.criterio = 'DIRETO' then
        insert into rateios (despesa_id, socio_id, percentual, valor)
        values (p_despesa, d.socio_direto_id, 0, v_resto);

      elsif d.criterio = 'POR_HORAS' then
        insert into rateios (despesa_id, socio_id, percentual, valor, horas_base)
        select p_despesa, h.socio_id, 0, round(v_resto * h.horas / t.total, 2), h.horas
        from horas_por_socio(d.aeronave_id,
                             coalesce(d.periodo_inicio, date_trunc('month', d.data)::date),
                             coalesce(d.periodo_fim, (date_trunc('month', d.data) + interval '1 month - 1 day')::date)) h
        cross join (select sum(horas) as total from horas_por_socio(d.aeronave_id,
                             coalesce(d.periodo_inicio, date_trunc('month', d.data)::date),
                             coalesce(d.periodo_fim, (date_trunc('month', d.data) + interval '1 month - 1 day')::date))) t
        where t.total > 0 and h.horas > 0;
      end if;

      -- IGUAL, ou POR_HORAS sem nenhuma hora no período
      if not exists (select 1 from rateios where despesa_id = p_despesa) then
        insert into rateios (despesa_id, socio_id, percentual, valor)
        select p_despesa, s.socio_id, 0, round(v_resto * s.cota / t.total, 2)
        from socios_ativos_em(d.data) s
        cross join (select sum(cota) as total from socios_ativos_em(d.data)) t;
      end if;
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

-- ------------------------------------------------------------ 8. permissões

-- 8a. Quem não fez login não executa função nenhuma; o resto segue igual.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
      and p.proowner = (select oid from pg_roles where rolname = current_user)
      and not exists (select 1 from pg_depend dp where dp.objid = p.oid and dp.deptype = 'e')
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon;

-- 8b. Funções que só outras funções do banco chamam: fora do alcance do app.
--     itens_de_voo devolvia valores a qualquer logado (inclusive o piloto);
--     as duas da agenda antiga confirmavam pedidos antes das 48 h.
revoke execute on function itens_de_voo(uuid) from authenticated;
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('assumir_blocos_livres', 'liberar_pedidos_do_bloco')
  loop
    execute format('revoke execute on function %s from authenticated', f);
  end loop;
end $$;

-- 8c. Reserva muda só pelas funções da agenda (cancelar_reserva,
--     editar_reserva), que conferem as regras. Com a policy, o sócio
--     confirmava o próprio pedido ou passava por cima de um bloqueio.
drop policy if exists reservas_propria on reservas;

-- 8d. Espectador só lê.
drop policy if exists aerodromos_socio on aerodromos;
create policy aerodromos_socio on aerodromos for insert
  with check (meu_perfil()::text in ('admin', 'socio', 'piloto'));
drop policy if exists comprovantes_gravar on storage.objects;
create policy comprovantes_gravar on storage.objects for insert
  with check (bucket_id = 'comprovantes' and meu_perfil()::text in ('admin', 'socio', 'piloto'));

-- 8e. Piloto programa e atualiza a manutenção pelo app, mas não conclui,
--     não apaga e não mexe na que já foi concluída fora de concluir_manutencao.
--     (Dentro da função o usuário do banco é o dono, não 'authenticated'.)
create or replace function manutencoes_guarda_piloto() returns trigger
  language plpgsql as
$$
begin
  if current_user <> 'authenticated' or coalesce(meu_perfil()::text, '') <> 'piloto' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'CONCLUIDA' then
    raise exception 'Manutenção concluída: só o administrador altera.';
  end if;
  if new.status = 'CONCLUIDA' then
    raise exception 'Concluir é pelo botão "Concluir manutenção".';
  end if;
  if new.deleted_at is not null then
    raise exception 'Só o administrador apaga a manutenção.';
  end if;
  return new;
end $$;
drop trigger if exists manutencoes_guarda_piloto on manutencoes;
create trigger manutencoes_guarda_piloto before insert or update on manutencoes
  for each row execute function manutencoes_guarda_piloto();

-- 8f. "Meu sócio" só vale para login ativo, de sócio ou admin, de sócio que
--     ainda está na sociedade. Antes bastava o vínculo do login: um login
--     desativado ou que virou espectador continuava reservando e marcando.
create or replace function meu_socio_ativo() returns uuid
  language sql stable security definer set search_path = public as
$$
  select s.id
  from socios s join usuarios u on u.id = s.usuario_id
  where s.usuario_id = auth.uid() and u.ativo
    and u.perfil::text in ('admin', 'socio')
    and (s.ativo_ate is null or s.ativo_ate >= current_date)
  limit 1
$$;
grant execute on function meu_socio_ativo() to authenticated, service_role;

-- 8g. As funções que agem "como o sócio" passam a usar meu_socio_ativo().

-- (de schema_v34_agenda_sem_dono.sql)
create or replace function reservar(p_inicio date, p_fim date, p_destino text, p_motivo text, p_socio uuid default null) returns uuid
  language plpgsql security definer set search_path = public as
$$
declare
  v_socio uuid; v_aeronave uuid; v_id uuid;
  v_tipos text[]; v_usados text[]; v_tem_direito boolean;
begin
  v_socio := meu_socio_ativo();
  if p_socio is not null and p_socio <> coalesce(v_socio, p_socio) and not sou_admin() then
    raise exception 'Só o administrador reserva em nome de outro sócio.';
  end if;
  if p_socio is not null and sou_admin() then v_socio := p_socio; end if;
  if v_socio is null then raise exception 'Só sócio reserva.'; end if;
  if p_inicio < current_date then raise exception 'Reserva no passado.'; end if;

  select id into v_aeronave from aeronaves where ativo order by created_at limit 1;
  perform conferir_reserva(v_aeronave, p_inicio, p_fim, null);

  v_tipos := tipos_do_periodo(p_inicio, p_fim);
  v_usados := direitos_usados(v_aeronave, v_socio, p_inicio);
  -- tem direito se nenhum dos tipos do período já foi usado no mês
  v_tem_direito := not exists (select 1 from unnest(v_tipos) t where t = any(v_usados));

  insert into reservas (aeronave_id, socio_id, inicio, fim, destino, motivo, origem, pendente, feriado, autor_id)
  values (v_aeronave, v_socio, p_inicio, p_fim, p_destino, p_motivo,
          case when v_tem_direito then 'SEMANA' else 'LIVRE' end::origem_reserva,
          not v_tem_direito,
          not v_tem_direito and periodo_tem_feriado(p_inicio, p_fim), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- (de schema_v34_agenda_sem_dono.sql)
create or replace function editar_reserva(p_id uuid, p_inicio date, p_fim date, p_destino text, p_motivo text, p_socio uuid default null) returns void
  language plpgsql security definer set search_path = public as
$$
declare r reservas%rowtype; v_meu uuid; v_socio uuid; v_mudou boolean; v_tipos text[]; v_usados text[]; v_tem_direito boolean;
begin
  select * into r from reservas where id = p_id and status = 'CONFIRMADA';
  if not found then raise exception 'Reserva não encontrada.'; end if;
  v_meu := meu_socio_ativo();
  if not (sou_admin() or r.socio_id = v_meu) then raise exception 'Só quem reservou (ou o administrador) edita.'; end if;
  v_socio := case when sou_admin() and p_socio is not null then p_socio else r.socio_id end;

  perform conferir_reserva(r.aeronave_id, p_inicio, p_fim, p_id);

  v_tipos := tipos_do_periodo(p_inicio, p_fim);
  v_usados := direitos_usados(r.aeronave_id, v_socio, p_inicio, p_id);
  v_tem_direito := not exists (select 1 from unnest(v_tipos) t where t = any(v_usados));
  v_mudou := (r.inicio, r.fim, r.socio_id) is distinct from (p_inicio, p_fim, v_socio);

  update reservas set socio_id = v_socio, inicio = p_inicio, fim = p_fim, destino = p_destino, motivo = p_motivo,
    origem = case when v_tem_direito then 'SEMANA' else 'LIVRE' end::origem_reserva,
    pendente = case when v_tem_direito then false when v_mudou then true else r.pendente end,
    feriado = (not v_tem_direito) and periodo_tem_feriado(p_inicio, p_fim)
  where id = p_id;
  if v_mudou then delete from reserva_respostas where reserva_id = p_id; end if;
end $$;

-- (de schema_v34_agenda_sem_dono.sql)
create or replace function responder_pedido(p_reserva uuid, p_concorda boolean) returns void
  language plpgsql security definer set search_path = public as
$$
declare r reservas%rowtype; v_meu uuid; v_outros int; v_sim int; v_nao int; v_quem text;
begin
  v_meu := meu_socio_ativo();
  if v_meu is null then raise exception 'Só sócio responde.'; end if;
  select * into r from reservas where id = p_reserva and status = 'CONFIRMADA' and pendente;
  if not found then raise exception 'Esse pedido já foi resolvido.'; end if;
  if r.socio_id = v_meu then raise exception 'O pedido é seu.'; end if;

  insert into reserva_respostas (reserva_id, socio_id, concorda) values (p_reserva, v_meu, p_concorda)
  on conflict (reserva_id, socio_id) do update set concorda = excluded.concorda, em = now();

  select count(*) into v_outros from socios_ativos_em(r.inicio) s where s.socio_id <> r.socio_id;
  select count(*) filter (where concorda), count(*) filter (where not concorda) into v_sim, v_nao
  from reserva_respostas where reserva_id = p_reserva;

  if v_nao > 0 then
    select string_agg(s.apelido, ', ') into v_quem
    from reserva_respostas rr join socios s on s.id = rr.socio_id
    where rr.reserva_id = p_reserva and not rr.concorda;
    update reservas set status = 'CANCELADA', cancelada_em = now(), cancelada_por = auth.uid(),
      motivo = left(coalesce(motivo || ' · ', '') || 'NEGADO: ' || v_quem || ' PRECISA DO AVIÃO', 200)
    where id = p_reserva;
  elsif v_sim >= v_outros then
    update reservas set pendente = false where id = p_reserva;
  end if;
end $$;

-- (de schema_v22_cancelou_libera.sql)
create or replace function cancelar_reserva(p_id uuid) returns uuid[]
  language plpgsql security definer set search_path = public as
$$
declare r reservas%rowtype; v_meu uuid;
begin
  select * into r from reservas where id = p_id and status = 'CONFIRMADA';
  if not found then raise exception 'Reserva não encontrada.'; end if;
  v_meu := meu_socio_ativo();
  if not (sou_admin() or r.socio_id = v_meu) then
    raise exception 'Só quem reservou (ou o administrador) cancela.';
  end if;

  update reservas set status = 'CANCELADA', cancelada_em = now(), cancelada_por = auth.uid() where id = p_id;
  return liberar_pedidos_do_bloco(r.aeronave_id, r.socio_id, r.inicio, r.fim);
end $$;

-- (de schema_v21_piloto_ve_divisao.sql)
create or replace function marcar_reembolso_socio(
  p_socio uuid,
  p_despesas uuid[] default null,
  p_desfazer boolean default false,
  p_comprovante text default null
) returns int
  language plpgsql security definer set search_path = public as
$$
declare v_meu_socio uuid; v_meu_piloto uuid; v_n int;
begin
  v_meu_socio := meu_socio_ativo();
  v_meu_piloto := meu_piloto_id();
  if not (sou_admin() or v_meu_socio = p_socio or v_meu_piloto is not null) then
    raise exception 'Só o sócio que deve, o piloto ou o administrador marca o pagamento.';
  end if;

  if p_desfazer then
    delete from reembolso_pagamentos pg
    using despesas d
    where pg.despesa_id = d.id and pg.socio_id = p_socio
      and d.deleted_at is null and d.reembolso_piloto_id is not null
      and (p_despesas is null or pg.despesa_id = any(p_despesas))
      and (v_meu_piloto is null or sou_admin() or d.reembolso_piloto_id = v_meu_piloto);
    get diagnostics v_n = row_count;
    update despesas set reembolsado_em = null, reembolsado_por = null
    where reembolso_piloto_id is not null and deleted_at is null
      and (p_despesas is null or id = any(p_despesas))
      and exists (select 1 from rateios r
                  where r.despesa_id = despesas.id
                    and not exists (select 1 from reembolso_pagamentos pg
                                    where pg.despesa_id = r.despesa_id and pg.socio_id = r.socio_id));
    return v_n;
  end if;

  insert into reembolso_pagamentos (despesa_id, socio_id, pago_por, comprovante_path)
  select r.despesa_id, r.socio_id, auth.uid(), p_comprovante
  from rateios r
  join despesas d on d.id = r.despesa_id
  where r.socio_id = p_socio
    and d.deleted_at is null and d.reembolso_piloto_id is not null and d.status <> 'PENDENTE'
    and (p_despesas is null or r.despesa_id = any(p_despesas))
    and (v_meu_piloto is null or sou_admin() or d.reembolso_piloto_id = v_meu_piloto)
  on conflict (despesa_id, socio_id) do update set comprovante_path = coalesce(excluded.comprovante_path, reembolso_pagamentos.comprovante_path);
  get diagnostics v_n = row_count;

  update despesas set reembolsado_em = current_date, reembolsado_por = auth.uid()
  where reembolso_piloto_id is not null and deleted_at is null and reembolsado_em is null
    and status <> 'PENDENTE'
    and not exists (select 1 from rateios r
                    where r.despesa_id = despesas.id
                      and not exists (select 1 from reembolso_pagamentos pg
                                      where pg.despesa_id = r.despesa_id and pg.socio_id = r.socio_id));
  return v_n;
end $$;

-- (de schema_v18_reembolso_por_socio.sql)
create or replace function marcar_reembolsado(p_despesa uuid, p_desfazer boolean default false) returns void
  language plpgsql security definer set search_path = public as
$$
declare d despesas%rowtype; v_meu_socio uuid;
begin
  select * into d from despesas where id = p_despesa and deleted_at is null and reembolso_piloto_id is not null;
  if not found then raise exception 'Reembolso não encontrado.'; end if;
  v_meu_socio := meu_socio_ativo();
  if not (sou_admin()
          or d.socio_direto_id = v_meu_socio
          or (d.socio_direto_id is null and v_meu_socio is not null)
          or d.reembolso_piloto_id = meu_piloto_id()) then
    raise exception 'Só o sócio que deve, o piloto ou o administrador marca o reembolso.';
  end if;

  if p_desfazer then
    delete from reembolso_pagamentos where despesa_id = p_despesa;
    update despesas set reembolsado_em = null, reembolsado_por = null where id = p_despesa;
  else
    insert into reembolso_pagamentos (despesa_id, socio_id, pago_por)
    select r.despesa_id, r.socio_id, auth.uid() from rateios r where r.despesa_id = p_despesa
    on conflict (despesa_id, socio_id) do nothing;
    update despesas set reembolsado_em = current_date, reembolsado_por = auth.uid() where id = p_despesa;
  end if;
end $$;

-- A versão de 3 argumentos (v18) ficou para trás quando o v21 acrescentou o comprovante.
drop function if exists marcar_reembolso_socio(uuid, uuid[], boolean);

-- ----------------------------------------- 9. aviso de reserva sem voo
-- Marca e diz se foi esta chamada que marcou: só quem marcou avisa (duas
-- visitas ao Início ao mesmo tempo, ou o disparo diário, mandavam em dobro).
drop function if exists registrar_aviso_sem_voo(uuid);
create function registrar_aviso_sem_voo(p_reserva uuid) returns boolean
  language sql security definer set search_path = public as
$$
  with m as (
    update reservas set aviso_sem_voo_em = now()
    where id = p_reserva and aviso_sem_voo_em is null
    returning 1
  )
  select exists (select 1 from m)
$$;
revoke execute on function registrar_aviso_sem_voo(uuid) from public, anon;
grant execute on function registrar_aviso_sem_voo(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
