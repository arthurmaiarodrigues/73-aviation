-- =====================================================================
-- v54 — Comprovante de pagamento na despesa (14/12/2026)
--
-- Pedido do Arthur: "ter como anexar o comprovante de pagamento à despesa".
-- A despesa já guarda a NOTA (comprovante_path); agora guarda também o
-- comprovante do PAGAMENTO (PIX, TED, boleto pago), no mesmo bucket
-- `comprovantes`. Não mexe em valor, rateio nem caixa.
--
-- Anexar é pela RPC (admin ou sócio — quem paga nem sempre é quem lançou)
-- e passa mesmo com o mês da despesa fechado: é só o papel.
--
-- Rodar no SQL Editor antes do deploy. Idempotente.
-- =====================================================================

alter table despesas add column if not exists pagamento_path text;
alter table despesas add column if not exists pagamento_em timestamptz;
alter table despesas add column if not exists pagamento_por uuid references auth.users(id);

-- mês fechado: anexar o comprovante do pagamento também passa
create or replace function barrar_mes_fechado() returns trigger
  language plpgsql as
$$
declare v_aeronave uuid; v_data date;
  v_livres text[] := array['reembolsado_em', 'reembolsado_por', 'pagamento_path', 'pagamento_em', 'pagamento_por', 'updated_at'];
begin
  if tg_table_name = 'despesas' and tg_op = 'UPDATE'
     and (to_jsonb(new) - v_livres) = (to_jsonb(old) - v_livres) then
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

-- anexar (ou tirar, com p_caminho nulo) o comprovante do pagamento
create or replace function anexar_pagamento_despesa(p_despesa uuid, p_caminho text) returns void
  language plpgsql security definer set search_path = public as
$$
declare d despesas%rowtype;
begin
  if not ve_valores() then
    raise exception 'Só o administrador e os sócios anexam comprovante de pagamento.';
  end if;
  select * into d from despesas where id = p_despesa and deleted_at is null;
  if not found then raise exception 'Despesa não encontrada.'; end if;

  if nullif(trim(p_caminho), '') is null then
    if d.pagamento_path is not null and not (sou_admin() or d.pagamento_por = auth.uid() or d.autor_id = auth.uid()) then
      raise exception 'Só quem anexou, quem lançou a despesa ou o administrador tira o comprovante.';
    end if;
    update despesas set pagamento_path = null, pagamento_em = null, pagamento_por = null where id = p_despesa;
  else
    update despesas set pagamento_path = trim(p_caminho), pagamento_em = now(), pagamento_por = auth.uid() where id = p_despesa;
  end if;
end $$;

revoke execute on function anexar_pagamento_despesa(uuid, text) from public, anon;
grant execute on function anexar_pagamento_despesa(uuid, text) to authenticated, service_role;

notify pgrst, 'reload schema';
