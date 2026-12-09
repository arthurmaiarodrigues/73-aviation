-- =====================================================================
-- schema_v52_tabela_de_conversao.sql — minutos → décimos de hora pela
-- TABELA DE CONVERSÃO do diário de bordo (08/12/2026).
--
-- Antes o banco arredondava a conta (round(segundos / 3600, 1)): 15 min
-- davam 0,3 h. A tabela do papel, que é a que o mecânico e o piloto usam:
--   0–3 min = 0,0 · 4–9 = 0,1 · 10–15 = 0,2 · 16–21 = 0,3 · 22–27 = 0,4
--   28–33 = 0,5 · 34–39 = 0,6 · 40–45 = 0,7 · 46–51 = 0,8 · 52–57 = 0,9
--   58–59 = hora seguinte
-- Em conta: piso de (minutos + 2) ÷ 6, em décimos. Só muda quando os
-- minutos terminam em 3, 9, 15, 21, 27… (a tabela arredonda para baixo).
-- No voo com várias pernas, cada perna é convertida e as pernas somadas,
-- como no diário.
--
-- Só troca as funções. Os voos já lançados são recalculados por script
-- (os meses fechados precisam ser reabertos para o voo mudar).
-- Rodar no SQL Editor. Idempotente.
-- =====================================================================

create or replace function decimos_da_tabela(p_minutos numeric) returns numeric
  language sql immutable as
$$
  select case when p_minutos is null then null
              else (floor((floor(p_minutos) + 2) / 6) / 10)::numeric(8,1) end
$$;

create or replace function minutos_de_voo(p_decolagem time, p_pouso time) returns numeric
  language sql immutable as
$$
  -- minutos do relógio (os segundos não contam, como no diário); pouso
  -- "antes" da decolagem = virou o dia
  select case
    when p_decolagem is null or p_pouso is null then null
    else ((extract(hour from p_pouso) * 60 + extract(minute from p_pouso))
          - (extract(hour from p_decolagem) * 60 + extract(minute from p_decolagem))
          + 1440)::numeric % 1440
  end
$$;

create or replace function tempo_de_voo(p_decolagem time, p_pouso time) returns numeric
  language sql immutable as
$$
  select decimos_da_tabela(minutos_de_voo(p_decolagem, p_pouso))
$$;

create or replace function tempo_das_pernas(p_decolagem time[], p_pouso time[]) returns numeric
  language sql immutable as
$$
  select case
    when p_decolagem is null or p_pouso is null then null
    when array_length(p_decolagem, 1) is null then null
    when array_length(p_decolagem, 1) <> array_length(p_pouso, 1) then null
    else (
      select sum(tempo_de_voo(p_decolagem[i], p_pouso[i]))::numeric(8,1)
      from generate_subscripts(p_decolagem, 1) i
    )
  end
$$;

grant execute on function decimos_da_tabela(numeric), minutos_de_voo(time, time) to authenticated, service_role;

notify pgrst, 'reload schema';
