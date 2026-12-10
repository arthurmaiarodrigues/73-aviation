import "server-only";

import { criarClienteServidor } from "@/lib/supabase/server";
import { semAcento } from "@/lib/formato";
import { emLista, soIds } from "@/lib/marcados";

/** Filtros da tela /reembolsos (somam ao recorte do perfil). */
export type FiltroReembolsos = {
  socioId?: string;
  pendentes?: boolean;
  confirmados?: boolean;
  /** Texto livre: descrição, cidade, observação — sem acento. */
  q?: string;
  de?: string;
  ate?: string;
  /** ids de sócio (só os dele, DIRETO) e/ou TODOS (os divididos entre os sócios). Vale qualquer um dos marcados. */
  socios?: string[];
  /** A_PAGAR ou PAGO. */
  situacao?: string;
  categoria?: string;
};

/**
 * Reembolso ao piloto: despesa que o piloto pagou do bolso por conta de um
 * sócio (`despesas.reembolso_piloto_id`). A RLS já limita o piloto às dele.
 */
export type Reembolso = {
  id: string;
  data: string;
  descricao: string;
  categoria: string;
  valor: number;
  /** null = de todos os sócios (rateio igual, caixa devolve ao piloto). */
  socio_id: string | null;
  socio: string;
  piloto_id: string;
  piloto: string;
  comprovante_path: string | null;
  observacao: string | null;
  /** Onde o piloto gastou (GOIÂNIA, PORTO SEGURO…). */
  cidade: string | null;
  reembolsado_em: string | null;
  /** PENDENTE só existe em lançamentos antigos: hoje o reembolso já nasce valendo. */
  status: "PENDENTE" | "APROVADA" | "RATEADA";
  criterio: "IGUAL" | "POR_HORAS" | "DIRETO" | "MANUAL";
  /** Dividido entre quem estava num voo (v49): a parte de cada um sai do rateio. */
  peloVoo: boolean;
  /** Quanto cabe a cada sócio (vazio enquanto o admin não confirma). */
  partes: { socio_id: string; valor: number }[];
  /** Sócios que já pagaram a parte deles ao piloto. */
  pagos: string[];
  /** Comprovante do PIX por sócio que pagou. */
  comprovantesPagos: { socio_id: string; caminho: string | null }[];
  pix: string | null;
};

const SELECT = `id, data, descricao, valor, socio_direto_id, reembolso_piloto_id, comprovante_path, observacao, cidade, reembolsado_em, status, criterio, rateio_pelo_voo,
  voos ( data, origem, destino ), categorias_despesa ( nome ), socios!despesas_socio_direto_id_fkey ( apelido ), pilotos ( nome, pix ), rateios ( socio_id, valor ),
  reembolso_pagamentos ( socio_id, pago_em, comprovante_path )`;

type Bruta = {
  id: string; data: string; descricao: string; valor: string | number; socio_direto_id: string | null; reembolso_piloto_id: string;
  comprovante_path: string | null; observacao: string | null; cidade: string | null; reembolsado_em: string | null;
  status: "PENDENTE" | "APROVADA" | "RATEADA"; criterio: "IGUAL" | "POR_HORAS" | "DIRETO" | "MANUAL";
  rateio_pelo_voo?: boolean | null; voos?: { data: string; origem: string | null; destino: string | null } | null;
  categorias_despesa: { nome: string } | null; socios: { apelido: string } | null; pilotos: { nome: string; pix: string | null } | null;
  rateios: { socio_id: string; valor: string | number }[] | null;
  reembolso_pagamentos: { socio_id: string; pago_em: string; comprovante_path: string | null }[] | null;
};

export async function listarReembolsos(aeronaveId: string, filtro: FiltroReembolsos = {}, limite = 300): Promise<Reembolso[]> {
  const supabase = await criarClienteServidor();
  let q = supabase
    .from("despesas")
    .select(SELECT)
    .eq("aeronave_id", aeronaveId)
    .is("deleted_at", null)
    .not("reembolso_piloto_id", "is", null)
    .order("reembolsado_em", { ascending: true, nullsFirst: true })
    .order("data", { ascending: false })
    .limit(limite);
  // o sócio vê o que é dele e o que é de todos
  if (filtro.socioId) q = q.or(`socio_direto_id.eq.${filtro.socioId},socio_direto_id.is.null`);
  if (filtro.pendentes) q = q.is("reembolsado_em", null);
  // o sócio só vê depois que o admin confere a divisão
  if (filtro.confirmados) q = q.neq("status", "PENDENTE");
  if (filtro.de) q = q.gte("data", filtro.de);
  if (filtro.ate) q = q.lte("data", filtro.ate);
  if (filtro.categoria) q = q.eq("categoria_id", Number(filtro.categoria));
  const ids = soIds(filtro.socios ?? []).join(",");
  const conta = [...(filtro.socios?.includes("TODOS") ? ["socio_direto_id.is.null"] : []), ...(ids ? [`socio_direto_id.in.(${ids})`] : [])];
  if (conta.length > 0) q = q.or(conta.join(","));
  if (filtro.situacao === "A_PAGAR") q = q.is("reembolsado_em", null);
  else if (filtro.situacao === "PAGO") q = q.filter("reembolsado_em", "not.is", "null");
  // `despesas.busca` = descrição + observação + cidade, caixa alta e sem acento
  const alvo = filtro.q ? semAcento(filtro.q.trim()).replace(/[%,().*]/g, " ").trim() : "";
  if (alvo) q = q.filter("busca", "ilike", `%${alvo}%`);
  const { data, error } = await q;
  if (error) throw new Error(`Reembolsos: ${error.message}`);
  return ((data ?? []) as unknown as Bruta[]).map((d) => ({
    id: d.id,
    data: d.data,
    descricao: d.descricao,
    categoria: d.categorias_despesa?.nome ?? "",
    valor: Number(d.valor),
    socio_id: d.socio_direto_id,
    socio:
      d.socio_direto_id !== null
        ? (d.socios?.apelido ?? "")
        : d.rateio_pelo_voo && d.voos
          ? `Voo de ${d.voos.data.slice(8, 10)}/${d.voos.data.slice(5, 7)} (${d.voos.origem ?? "?"} → ${d.voos.destino ?? "?"})`
          : d.criterio === "POR_HORAS"
            ? "Todos (pelas horas)"
            : "Todos",
    piloto_id: d.reembolso_piloto_id,
    piloto: d.pilotos?.nome ?? "",
    comprovante_path: d.comprovante_path,
    observacao: d.observacao,
    cidade: d.cidade,
    reembolsado_em: d.reembolsado_em,
    status: d.status,
    criterio: d.criterio,
    peloVoo: d.rateio_pelo_voo === true,
    partes: (d.rateios ?? []).map((r) => ({ socio_id: r.socio_id, valor: Number(r.valor) })),
    pagos: (d.reembolso_pagamentos ?? []).map((p) => p.socio_id),
    comprovantesPagos: (d.reembolso_pagamentos ?? []).map((p) => ({ socio_id: p.socio_id, caminho: p.comprovante_path })),
    pix: d.pilotos?.pix ?? null,
  }));
}

/** "divididos entre os sócios + só ARTHUR e CAETANO" — o filtro por conta de quem, escrito no papel. */
export function rotuloPorConta(marcados: string[], socios: { id: string; apelido: string }[]): string | null {
  const nomes = emLista(socios.filter((s) => marcados.includes(s.id)).map((s) => s.apelido));
  return [marcados.includes("TODOS") ? "divididos entre os sócios" : null, nomes ? `só ${nomes}` : null].filter(Boolean).join(" + ") || null;
}

/** Quanto cada sócio ainda deve ao piloto, somando as partes não pagas. */
export function devidoPorSocio(reembolsos: Reembolso[]): { socio_id: string; valor: number; itens: number }[] {
  const mapa = new Map<string, { socio_id: string; valor: number; itens: number }>();
  for (const r of reembolsos) {
    if (r.status === "PENDENTE") continue;
    for (const p of r.partes) {
      if (r.pagos.includes(p.socio_id)) continue;
      const atual = mapa.get(p.socio_id) ?? { socio_id: p.socio_id, valor: 0, itens: 0 };
      atual.valor = Math.round((atual.valor + p.valor) * 100) / 100;
      atual.itens += 1;
      mapa.set(p.socio_id, atual);
    }
  }
  return [...mapa.values()].sort((a, b) => b.valor - a.valor);
}
