-- v57 — O piloto marca a agenda em nome de um sócio (22/12/2026).
--
-- Pedido do Arthur: "libera o piloto para marcar a agenda do avião em nome
-- de algum sócio". O piloto escolhe o sócio (obrigatório); a reserva conta
-- nos dias daquele sócio (cabe_nos_dias, v55) e, se passar da parte dele,
-- vira pedido aos outros sócios, como sempre. O piloto edita e cancela só
-- as reservas que ele mesmo lançou; não troca o sócio de uma reserva
-- (isso continua sendo do administrador).
--
-- Rodar inteiro no SQL Editor. Idempotente.

-- Piloto com login ativo e cadastro ativo.
create or replace function meu_piloto_ativo() returns uuid
  language sql stable security definer set search_path = public as
$$
  select p.id
  from pilotos p join usuarios u on u.id = p.usuario_id
  where p.usuario_id = auth.uid() and u.ativo and p.ativo
    and u.perfil::text = 'piloto'
  limit 1
$$;
revoke all on function meu_piloto_ativo() from public;
grant execute on function meu_piloto_ativo() to authenticated, service_role;

-- Sócio que pode receber reserva no período (está na sociedade nas datas).
create or replace function socio_reserva_valido(p_socio uuid, p_inicio date, p_fim date) returns boolean
  language sql stable security definer set search_path = public as
$$
  select exists (
    select 1 from socios s
    where s.id = p_socio
      and (s.ativo_desde is null or s.ativo_desde <= p_inicio)
      and (s.ativo_ate is null or s.ativo_ate >= coalesce(p_fim, p_inicio))
  )
$$;
revoke all on function socio_reserva_valido(uuid, date, date) from public;
grant execute on function socio_reserva_valido(uuid, date, date) to authenticated, service_role;

create or replace function reservar(p_inicio date, p_fim date, p_destino text, p_motivo text, p_socio uuid default null) returns uuid
  language plpgsql security definer set search_path = public as
$$
declare
  v_socio uuid; v_aeronave uuid; v_id uuid; v_tem_direito boolean;
begin
  v_socio := meu_socio_ativo();
  if meu_piloto_ativo() is not null then
    -- Piloto: sempre em nome de um sócio.
    if p_socio is null then raise exception 'Escolha em nome de qual sócio é a reserva.'; end if;
    v_socio := p_socio;
  elsif p_socio is not null and p_socio <> coalesce(v_socio, p_socio) and not sou_admin() then
    raise exception 'Só o administrador ou o piloto reserva em nome de outro sócio.';
  elsif p_socio is not null and sou_admin() then
    v_socio := p_socio;
  end if;
  if v_socio is null then raise exception 'Só sócio reserva.'; end if;
  if p_inicio < current_date then raise exception 'Reserva no passado.'; end if;
  if not socio_reserva_valido(v_socio, p_inicio, coalesce(p_fim, p_inicio)) then
    raise exception 'Esse sócio não está na sociedade nessas datas.';
  end if;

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
declare r reservas%rowtype; v_meu uuid; v_socio uuid; v_mudou boolean; v_tem_direito boolean; v_piloto boolean;
begin
  select * into r from reservas where id = p_id and status = 'CONFIRMADA';
  if not found then raise exception 'Reserva não encontrada.'; end if;
  v_meu := meu_socio_ativo();
  v_piloto := meu_piloto_ativo() is not null and r.autor_id = auth.uid();
  if not (sou_admin() or r.socio_id = v_meu or v_piloto) then
    raise exception 'Só quem reservou (ou o administrador) edita.';
  end if;
  v_socio := case when sou_admin() and p_socio is not null then p_socio else r.socio_id end;
  if v_socio <> r.socio_id and not socio_reserva_valido(v_socio, p_inicio, coalesce(p_fim, p_inicio)) then
    raise exception 'Esse sócio não está na sociedade nessas datas.';
  end if;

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

create or replace function cancelar_reserva(p_id uuid) returns uuid[]
  language plpgsql security definer set search_path = public as
$$
declare r reservas%rowtype; v_meu uuid;
begin
  select * into r from reservas where id = p_id and status = 'CONFIRMADA';
  if not found then raise exception 'Reserva não encontrada.'; end if;
  v_meu := meu_socio_ativo();
  if not (sou_admin() or r.socio_id = v_meu
          or (meu_piloto_ativo() is not null and r.autor_id = auth.uid())) then
    raise exception 'Só quem reservou (ou o administrador) cancela.';
  end if;

  update reservas set status = 'CANCELADA', cancelada_em = now(), cancelada_por = auth.uid() where id = p_id;
  return liberar_pedidos_do_bloco(r.aeronave_id, r.socio_id, r.inicio, r.fim);
end $$;

notify pgrst, 'reload schema';
