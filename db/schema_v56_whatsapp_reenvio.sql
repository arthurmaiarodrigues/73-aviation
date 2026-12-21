-- =====================================================================
-- v56 — Reenvio do WhatsApp quando o modelo ainda não estava aprovado
-- (21/12/2026)
--
-- Aviso que a Meta recusa com "(#132001) Template name does not exist"
-- (modelo em análise) é mandado de novo sozinho: o disparo diário e a
-- abertura do Início procuram essas falhas das últimas 72 h e reenviam.
-- Para isso o envio guarda as lacunas como vieram (o "corpo" é só texto
-- para ler) e marca quando já foi reenviado, para não sair duas vezes.
-- =====================================================================

alter table whatsapp_envios add column if not exists lacunas jsonb;
alter table whatsapp_envios add column if not exists reenviado_em timestamptz;

create index if not exists whatsapp_envios_reenviar_idx
  on whatsapp_envios (created_at)
  where ok = false and reenviado_em is null;

notify pgrst, 'reload schema';
