import "server-only";

import webpush from "web-push";

import { criarClienteAdmin } from "@/lib/supabase/admin";
import { enviarWhatsapp, type AvisoWhatsapp } from "@/lib/whatsapp";

export type Aviso = {
  titulo: string;
  corpo: string;
  url?: string;
  tag?: string;
  /**
   * O mesmo aviso pelo WhatsApp: qual modelo aprovado na Meta e o
   * conteúdo das lacunas. Sem isso o aviso fica só no push.
   */
  whatsapp?: AvisoWhatsapp;
};

/** Chaves VAPID válidas? Nunca lança: aviso é acessório, a ação principal não pode cair por causa dele. */
function configurado(): boolean {
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const priv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!pub || !priv) return false;
  const assunto = process.env.VAPID_SUBJECT?.trim();
  const subject = assunto && /^(mailto:|https?:\/\/)/.test(assunto) ? assunto : "mailto:arthurmaiarodrigues@gmail.com";
  try {
    webpush.setVapidDetails(subject, pub, priv);
    return true;
  } catch (e) {
    console.error("push: chaves VAPID inválidas —", e instanceof Error ? e.message : e);
    return false;
  }
}

type Admin = ReturnType<typeof criarClienteAdmin>;

/** Push nos aparelhos inscritos. Inscrição morta (410/404) é apagada. */
async function enviarPush(admin: Admin, ids: string[], aviso: Aviso): Promise<number> {
  if (!configurado()) return 0;
  const { data: inscricoes } = await admin.from("push_inscricoes").select("id, endpoint, p256dh, auth").in("usuario_id", ids);
  let enviados = 0;
  for (const i of inscricoes ?? []) {
    try {
      await webpush.sendNotification({ endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, JSON.stringify({ ...aviso, url: aviso.url ?? "/inicio" }), { TTL: 60 * 60 * 24 });
      enviados++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await admin.from("push_inscricoes").delete().eq("id", i.id);
    }
  }
  return enviados;
}

/**
 * Manda um aviso para os usuários indicados (por id ou por perfil), nos
 * dois caminhos: push no celular e WhatsApp de quem tem o telefone
 * cadastrado. Acessório: falha de envio não derruba a ação que chamou.
 * Devolve quantos push saíram (o WhatsApp fica em whatsapp_envios).
 */
export async function notificar(destino: { usuarios?: string[]; perfis?: ("admin" | "socio" | "piloto")[] }, aviso: Aviso): Promise<number> {
  try {
    const admin = criarClienteAdmin();
    let ids = destino.usuarios ?? [];
    if (destino.perfis?.length) {
      const { data } = await admin.from("usuarios").select("id").in("perfil", destino.perfis).eq("ativo", true);
      ids = [...new Set([...ids, ...(data ?? []).map((u) => u.id as string)])];
    }
    if (ids.length === 0) return 0;
    const [enviados] = await Promise.all([
      enviarPush(admin, ids, aviso),
      aviso.whatsapp ? enviarWhatsapp(ids, { titulo: aviso.titulo, whatsapp: aviso.whatsapp, tag: aviso.tag }) : Promise.resolve(0),
    ]);
    return enviados;
  } catch (e) {
    console.error("push:", e);
    return 0;
  }
}

/**
 * Aviso da agenda (reserva confirmada, alterada, cancelada): vai para TODOS —
 * sócios na sociedade e pilotos ativos (pedido do Arthur, 23/12/2026). `exceto`
 * tira quem fez a ação (já viu na tela) e quem recebeu um aviso próprio (o dono
 * da reserva), para ninguém receber duas mensagens do mesmo fato.
 */
export async function notificarAgenda(aviso: Aviso, exceto: (string | null | undefined)[] = []): Promise<number> {
  try {
    const admin = criarClienteAdmin();
    const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Bahia" });
    const [{ data: socios }, { data: pilotos }] = await Promise.all([
      admin.from("socios").select("usuario_id, ativo_ate").not("usuario_id", "is", null),
      admin.from("usuarios").select("id").eq("perfil", "piloto").eq("ativo", true),
    ]);
    const fora = new Set(exceto.filter(Boolean) as string[]);
    const ids = [
      ...(socios ?? []).filter((s) => !s.ativo_ate || (s.ativo_ate as string) >= hoje).map((s) => s.usuario_id as string),
      ...(pilotos ?? []).map((p) => p.id as string),
    ].filter((id) => !fora.has(id));
    const unicos = [...new Set(ids)];
    if (unicos.length === 0) return 0;
    return await notificar({ usuarios: unicos }, aviso);
  } catch (e) {
    console.error("aviso da agenda:", e);
    return 0;
  }
}
