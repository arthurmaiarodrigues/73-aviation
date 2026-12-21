import "server-only";

import { criarClienteAdmin } from "@/lib/supabase/admin";

/**
 * Quem tem parte no rateio de cada despesa e quanto: login do sócio → valor
 * somado. É o que decide quem recebe aviso — só quem vai pagar alguma coisa
 * (antes o reembolso de um sócio ia para todos, e o administrador recebia
 * todos). Pela chave secreta: o piloto que lança não lê o cadastro de sócios.
 */
export async function partesDoRateio(despesas: string[]): Promise<Map<string, number>> {
  const partes = new Map<string, number>();
  if (despesas.length === 0) return partes;
  const admin = criarClienteAdmin();
  const { data } = await admin.from("rateios").select("valor, socios(usuario_id)").in("despesa_id", despesas);
  for (const r of data ?? []) {
    const usuario = (r.socios as unknown as { usuario_id: string | null } | null)?.usuario_id;
    const valor = Number(r.valor);
    if (!usuario || !(valor > 0)) continue;
    partes.set(usuario, Math.round(((partes.get(usuario) ?? 0) + valor) * 100) / 100);
  }
  return partes;
}
