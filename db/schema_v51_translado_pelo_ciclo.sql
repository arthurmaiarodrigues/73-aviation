-- =====================================================================
-- v51 — Translado e voos de teste da revisão divididos pelas horas do
-- ciclo daquela revisão (08/12/2026).
--
-- Arthur: "as horas de translado para revisão [devem] ser calculadas sobre
-- a hora de uso referente à revisão que está sendo realizada". Antes o
-- translado (natureza TRANSLADO_MANUTENCAO / VOO_TESTE) era dividido em
-- partes iguais entre os sócios ativos — quem quase não voou no ciclo
-- pagava a mesma hora de translado de quem mais voou.
--
-- Regra:
--   · voos da revisão = os ponteiros da manutenção (voo_translado_id,
--     voo_teste_id) + todo voo TRANSLADO_MANUTENCAO / VOO_TESTE de 3 dias
--     antes da entrada na oficina a 3 dias depois da saída;
--   · ciclo = da execução anterior do item de revisão (50 h, 100 h…) até a
--     entrada na oficina — o mesmo período dos itens por uso da nota;
--   · cada voo da revisão ganha a divisão (voo_socios) na proporção das
--     horas de cada sócio no ciclo, sem contar translados e testes.
-- Como a divisão é proporção (v49), o voo continua com as horas dele; só a
-- parte de cada sócio muda. Mês fechado não é mexido.
--
-- Recalcula sozinho quando a manutenção muda, quando entra execução do
-- plano e quando um voo muda (o próprio translado ou um voo do ciclo).
-- Rodar no SQL Editor depois do v50. Idempotente.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Voos da revisão
-- ---------------------------------------------------------------------
create or replace function voos_da_manutencao(p_manutencao uuid) returns setof uuid
  language sql stable security definer set search_path = public as
$$
  select v.id
  from manutencoes m
  join voos v on v.aeronave_id = m.aeronave_id and v.deleted_at is null
  where m.id = p_manutencao and m.deleted_at is null
    and (
      v.id = m.voo_translado_id or v.id = m.voo_teste_id
      or (v.natureza in ('TRANSLADO_MANUTENCAO', 'VOO_TESTE')
          and v.data between m.data_inicio - 3 and coalesce(m.data_fim, greatest(m.data_inicio, current_date)) + 3)
    )
$$;

-- ---------------------------------------------------------------------
-- 2. Ciclo da revisão: item do plano, início e fim
-- ---------------------------------------------------------------------
create or replace function ciclo_da_manutencao(p_manutencao uuid, out item_id uuid, out inicio date, out fim date)
  language plpgsql stable security definer set search_path = public as
$$
declare m manutencoes%rowtype; v_num text;
begin
  select * into m from manutencoes where id = p_manutencao and deleted_at is null;
  if not found then return; end if;

  -- a revisão executada nesta ida à oficina (a maior, quando há 50 h e 100 h)
  select p.id into item_id
  from plano_execucoes e join plano_manutencao p on p.id = e.plano_item_id
  where e.manutencao_id = m.id and p.descricao ~* '^REVIS[ÃA]O \d+ ?H$'
  order by p.intervalo_horas desc nulls last
  limit 1;

  -- ainda sem execução gravada: pelo nome da manutenção ("REVISÃO DE 100 H", "REVISAO 50H")
  if item_id is null then
    v_num := substring(m.descricao from '(\d+) ?H');
    if v_num is not null then
      select p.id into item_id from plano_manutencao p
      where p.aeronave_id = m.aeronave_id and p.descricao ~* ('^REVIS[ÃA]O ' || v_num || ' ?H$')
      limit 1;
    end if;
  end if;
  if item_id is null then return; end if;

  select max(e.data) into inicio
  from plano_execucoes e
  where e.plano_item_id = item_id and e.data < m.data_inicio
    and e.manutencao_id is distinct from m.id;
  if inicio is null then
    select min(v.data) into inicio from voos v where v.aeronave_id = m.aeronave_id and v.deleted_at is null;
  end if;
  fim := m.data_inicio;
end $$;

-- ---------------------------------------------------------------------
-- 3. Horas de cada sócio no ciclo (sem translados e testes)
-- ---------------------------------------------------------------------
create or replace function horas_do_ciclo(p_manutencao uuid)
  returns table (socio_id uuid, horas numeric)
  language sql stable security definer set search_path = public as
$$
  select vs.socio_id, sum(vs.horas)
  from manutencoes m
  cross join lateral ciclo_da_manutencao(m.id) c
  join voos v on v.aeronave_id = m.aeronave_id and v.deleted_at is null
             and v.data between c.inicio and c.fim
             and v.natureza not in ('TRANSLADO_MANUTENCAO', 'VOO_TESTE')
             and v.id not in (select voos_da_manutencao(m.id))
  join v_voo_socio vs on vs.voo_id = v.id
  where m.id = p_manutencao and c.inicio is not null
    and vs.socio_id is not null and vs.horas > 0
  group by vs.socio_id
$$;

-- ---------------------------------------------------------------------
-- 4. Aplica a divisão nos voos da revisão
-- ---------------------------------------------------------------------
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
    where d.aeronave_id = v_aeronave and d.deleted_at is null and d.criterio = 'POR_HORAS'
      and r.data between coalesce(d.periodo_inicio, date_trunc('month', d.data)::date)
                     and coalesce(d.periodo_fim, (date_trunc('month', d.data) + interval '1 month - 1 day')::date)
      and not mes_fechado(d.aeronave_id, d.data);
    n := n + 1;
  end loop;
  return n;
end $$;

-- só o banco chama (gatilhos) — e o admin, pela RPC abaixo
revoke execute on function voos_da_manutencao(uuid) from public, anon, authenticated;
revoke execute on function ciclo_da_manutencao(uuid) from public, anon, authenticated;
revoke execute on function dividir_voos_da_manutencao(uuid) from public, anon, authenticated;
revoke execute on function horas_do_ciclo(uuid) from public, anon;
grant execute on function horas_do_ciclo(uuid) to authenticated;
grant execute on function voos_da_manutencao(uuid), ciclo_da_manutencao(uuid), horas_do_ciclo(uuid), dividir_voos_da_manutencao(uuid) to service_role;

create or replace function redividir_voos_da_manutencao(p_manutencao uuid) returns integer
  language plpgsql security definer set search_path = public as
$$
begin
  if not sou_admin() then raise exception 'Só o administrador refaz a divisão dos voos da revisão.'; end if;
  return dividir_voos_da_manutencao(p_manutencao);
end $$;
revoke execute on function redividir_voos_da_manutencao(uuid) from public, anon;
grant execute on function redividir_voos_da_manutencao(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. Gatilhos
-- ---------------------------------------------------------------------
-- Manutenção criada/alterada (datas, status, voos ligados)
create or replace function manutencoes_dividir_voos() returns trigger
  language plpgsql security definer set search_path = public as
$$
begin
  if new.deleted_at is null then
    perform dividir_voos_da_manutencao(new.id);
  end if;
  return null;
end $$;

drop trigger if exists manutencoes_dividir_voos on manutencoes;
create trigger manutencoes_dividir_voos after insert or update of data_inicio, data_fim, status, voo_translado_id, voo_teste_id, deleted_at
  on manutencoes for each row execute function manutencoes_dividir_voos();

-- Execução do plano gravada na conclusão (descobre qual revisão foi)
create or replace function plano_execucoes_dividir_voos() returns trigger
  language plpgsql security definer set search_path = public as
$$
begin
  if new.manutencao_id is not null then
    perform dividir_voos_da_manutencao(new.manutencao_id);
  end if;
  return null;
end $$;

drop trigger if exists plano_execucoes_dividir_voos on plano_execucoes;
create trigger plano_execucoes_dividir_voos after insert or update of data, manutencao_id, plano_item_id
  on plano_execucoes for each row execute function plano_execucoes_dividir_voos();

-- Voo lançado ou corrigido: o translado em si, ou um voo dentro do ciclo
create or replace function voos_dividir_revisao() returns trigger
  language plpgsql security definer set search_path = public as
$$
declare r record; v_aeronave uuid; v_datas date[];
begin
  v_aeronave := coalesce(new.aeronave_id, old.aeronave_id);
  v_datas := array_remove(array[new.data, old.data], null);
  for r in
    select m.id
    from manutencoes m
    cross join lateral ciclo_da_manutencao(m.id) c
    where m.aeronave_id = v_aeronave and m.deleted_at is null and c.inicio is not null
      and exists (select 1 from unnest(v_datas) d
                  where d between c.inicio and coalesce(m.data_fim, greatest(m.data_inicio, current_date)) + 3)
  loop
    perform dividir_voos_da_manutencao(r.id);
  end loop;
  return null;
end $$;

drop trigger if exists voos_dividir_revisao on voos;
create trigger voos_dividir_revisao after insert or update of data, natureza, horas, socio_id, deleted_at
  on voos for each row execute function voos_dividir_revisao();

-- ---------------------------------------------------------------------
-- 6. Aplica agora nas manutenções que existem (mês aberto)
-- ---------------------------------------------------------------------
select m.id, m.descricao, dividir_voos_da_manutencao(m.id) as voos_redivididos
from manutencoes m where m.deleted_at is null;

notify pgrst, 'reload schema';
