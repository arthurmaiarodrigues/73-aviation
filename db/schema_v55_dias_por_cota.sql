-- =====================================================================
-- schema_v55_dias_por_cota.sql — a agenda passa a contar DIAS.
-- Rodar no SQL Editor depois do v54. Idempotente.
--
-- Decisão do Arthur em 14/12/2026 (a sociedade voltou a 3 sócios, 1/3
-- cada): no lugar de "uma semana e um fim de semana por mês", cada sócio
-- tem, em cada mês, a SUA PARTE DOS DIAS pela cota —
--   · dias de seg a qui do mês × cota  (arredondado)
--   · dias de sex a dom do mês × cota  (arredondado)
-- Ex.: dezembro/2026 tem 19 dias seg–qui e 12 sex–dom → 6 + 4 para cada.
--
-- A cota é a do sócio dividida pela soma das cotas dos sócios ativos no
-- ÚLTIMO dia do mês (quem sai no meio do mês já não entra na conta).
-- Ele marca os dias quando quiser, por ordem de chegada. Enquanto a
-- reserva couber na parte dele (em cada mês que ela toca), confirma na
-- hora; passou, vira PEDIDO aos outros (regras do pedido iguais: qualquer
-- "preciso" cancela, todos concordando confirma, 48 h sem objeção
-- confirma, feriado só com todos).
-- =====================================================================

-- ---------------------------------------------------------------------
-- A parte de cada sócio no mês e quanto ele já usou.
-- ---------------------------------------------------------------------
create or replace function direitos_do_mes(p_aeronave uuid, p_mes date, p_ignorar uuid default null)
  returns table (
    socio_id uuid, apelido text, parte numeric,
    semana_direito int, semana_usados int, fds_direito int, fds_usados int
  )
  language sql stable security definer set search_path = public as
$$
  with m as (
    select date_trunc('month', p_mes)::date as ini,
           (date_trunc('month', p_mes) + interval '1 month - 1 day')::date as fim
  ),
  dias as (
    select count(*) filter (where extract(isodow from d) between 1 and 4)::int as semana,
           count(*) filter (where extract(isodow from d) between 5 and 7)::int as fds
    from m cross join generate_series(m.ini, m.fim, interval '1 day') d
  ),
  ativos as (select a.socio_id, a.cota from m cross join socios_ativos_em(m.fim) a),
  total as (select nullif(sum(cota), 0) as t from ativos),
  usados as (
    select r.socio_id,
           count(*) filter (where extract(isodow from d) between 1 and 4)::int as semana,
           count(*) filter (where extract(isodow from d) between 5 and 7)::int as fds
    from m
    cross join reservas r
    cross join lateral generate_series(greatest(r.inicio::date, m.ini), least(r.fim::date, m.fim), interval '1 day') d
    where r.aeronave_id = p_aeronave and r.status = 'CONFIRMADA' and not r.pendente
      and r.inicio::date <= m.fim and r.fim::date >= m.ini
      and (p_ignorar is null or r.id <> p_ignorar)
    group by r.socio_id
  )
  select s.id, s.apelido, round(a.cota / t.t, 4),
         round(dias.semana * a.cota / t.t)::int, coalesce(u.semana, 0),
         round(dias.fds * a.cota / t.t)::int, coalesce(u.fds, 0)
  from ativos a
  join socios s on s.id = a.socio_id
  cross join total t
  cross join dias
  left join usados u on u.socio_id = a.socio_id
  order by s.apelido
$$;

-- O período cabe na parte do sócio em todos os meses que ele toca?
create or replace function cabe_nos_dias(p_aeronave uuid, p_socio uuid, p_inicio date, p_fim date, p_ignorar uuid default null)
  returns boolean
  language sql stable security definer set search_path = public as
$$
  select not exists (
    select 1
    from (
      select date_trunc('month', d)::date as mes,
             count(*) filter (where extract(isodow from d) between 1 and 4) as semana,
             count(*) filter (where extract(isodow from d) between 5 and 7) as fds
      from generate_series(p_inicio, p_fim, interval '1 day') d
      group by 1
    ) n
    left join lateral (
      select * from direitos_do_mes(p_aeronave, n.mes, p_ignorar) x where x.socio_id = p_socio
    ) x on true
    where x.socio_id is null
       or n.semana + x.semana_usados > x.semana_direito
       or n.fds + x.fds_usados > x.fds_direito
  )
$$;

-- ---------------------------------------------------------------------
-- Reservar / editar: a mesma régua, agora em dias (resto igual ao v50).
-- ---------------------------------------------------------------------
create or replace function reservar(p_inicio date, p_fim date, p_destino text, p_motivo text, p_socio uuid default null) returns uuid
  language plpgsql security definer set search_path = public as
$$
declare
  v_socio uuid; v_aeronave uuid; v_id uuid; v_tem_direito boolean;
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

  v_tem_direito := cabe_nos_dias(v_aeronave, v_socio, p_inicio, p_fim, null);

  insert into reservas (aeronave_id, socio_id, inicio, fim, destino, motivo, origem, pendente, feriado, autor_id)
  values (v_aeronave, v_socio, p_inicio, p_fim, p_destino, p_motivo,
          case when v_tem_direito then 'SEMANA' else 'LIVRE' end::origem_reserva,
          not v_tem_direito,
          not v_tem_direito and periodo_tem_feriado(p_inicio, p_fim), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function editar_reserva(p_id uuid, p_inicio date, p_fim date, p_destino text, p_motivo text, p_socio uuid default null) returns void
  language plpgsql security definer set search_path = public as
$$
declare r reservas%rowtype; v_meu uuid; v_socio uuid; v_mudou boolean; v_tem_direito boolean;
begin
  select * into r from reservas where id = p_id and status = 'CONFIRMADA';
  if not found then raise exception 'Reserva não encontrada.'; end if;
  v_meu := meu_socio_ativo();
  if not (sou_admin() or r.socio_id = v_meu) then raise exception 'Só quem reservou (ou o administrador) edita.'; end if;
  v_socio := case when sou_admin() and p_socio is not null then p_socio else r.socio_id end;

  perform conferir_reserva(r.aeronave_id, p_inicio, p_fim, p_id);

  v_tem_direito := cabe_nos_dias(r.aeronave_id, v_socio, p_inicio, p_fim, p_id);
  v_mudou := (r.inicio, r.fim, r.socio_id) is distinct from (p_inicio, p_fim, v_socio);

  update reservas set socio_id = v_socio, inicio = p_inicio, fim = p_fim, destino = p_destino, motivo = p_motivo,
    origem = case when v_tem_direito then 'SEMANA' else 'LIVRE' end::origem_reserva,
    pendente = case when v_tem_direito then false when v_mudou then true else r.pendente end,
    feriado = (not v_tem_direito) and periodo_tem_feriado(p_inicio, p_fim)
  where id = p_id;
  if v_mudou then delete from reserva_respostas where reserva_id = p_id; end if;
end $$;

revoke all on function direitos_do_mes(uuid, date, uuid) from public, anon;
revoke all on function cabe_nos_dias(uuid, uuid, date, date, uuid) from public, anon;
grant execute on function direitos_do_mes(uuid, date, uuid) to authenticated, service_role;
grant execute on function cabe_nos_dias(uuid, uuid, date, date, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Pedidos em aberto que, pela régua nova, cabem na parte do sócio:
-- confirmam agora (um de cada vez, na ordem em que foram feitos).
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select id, aeronave_id, socio_id, inicio, fim from reservas
    where status = 'CONFIRMADA' and pendente and fim >= current_date
    order by created_at
  loop
    if cabe_nos_dias(r.aeronave_id, r.socio_id, r.inicio, r.fim, r.id) then
      update reservas set pendente = false, origem = 'SEMANA', feriado = false where id = r.id;
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
