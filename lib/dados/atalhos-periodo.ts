import "server-only";

import { criarClienteServidor } from "@/lib/supabase/server";
import { listarPlano } from "@/lib/dados/manutencao";
import { data as fmtData, hoje, trimestreDe } from "@/lib/formato";

export type AtalhoPeriodo = { rotulo: string; de: string; ate: string };

/**
 * Atalhos de período das janelas "Exportar" (06/12/2026, Arthur: "coloca os
 * atalhos de período em todas as janelas"). Os mesmos recortes das horas do
 * Início: trimestre, ano e o ciclo de cada revisão (da última execução até
 * hoje). `revisoes: false` deixa só os do calendário (contas a pagar, por
 * exemplo, não têm nada a ver com revisão).
 */
export async function atalhosDePeriodo(aeronaveId: string, opcoes: { revisoes?: boolean } = {}): Promise<AtalhoPeriodo[]> {
  const h = hoje();
  const tri = trimestreDe(h);
  const ano = h.slice(0, 4);
  const calendario: AtalhoPeriodo[] = [
    { rotulo: "Trimestre", de: tri.inicio, ate: tri.fim },
    { rotulo: `Ano de ${ano}`, de: `${ano}-01-01`, ate: `${ano}-12-31` },
  ];
  if (opcoes.revisoes === false) return calendario;
  const plano = await listarPlano(aeronaveId).catch(() => []);
  const revisoes = plano
    .filter((p) => /^REVIS[ÃA]O \d+ ?H$/.test(p.descricao) && p.ultima_data)
    .sort((a, b) => (a.intervalo_horas ?? 0) - (b.intervalo_horas ?? 0))
    .map((p) => ({
      rotulo: `${p.descricao.replace("REVISÃO", "Revisão").replace(/(\d+) ?H$/, "$1 h")} (desde ${fmtData(p.ultima_data!)})`,
      de: p.ultima_data!,
      ate: h,
    }));
  return [...calendario, ...revisoes];
}

/** Atalho do período das horas de uma despesa: `ate` nulo = até a data da despesa. */
export type AtalhoDasHoras = { rotulo: string; de: string; ate: string | null };

const REVISAO = /^REVIS[ÃA]O (\d+) ?H$/i;

/**
 * Atalhos do "Horas de … até" da despesa (14/12/2026, Arthur: "ter a opção
 * de escolher data ou algum evento específico, como por exemplo a última
 * revisão de 100h"):
 * - o ciclo de cada revisão feita: da revisão anterior do mesmo tipo até a
 *   entrada na oficina — o mesmo período que os itens por uso da nota usam;
 * - desde a última revisão de cada tipo até a data da despesa.
 */
export async function atalhosDasHoras(aeronaveId: string): Promise<AtalhoDasHoras[]> {
  const supabase = await criarClienteServidor();
  const { data, error } = await supabase
    .from("plano_execucoes")
    .select("data, manutencao_id, plano_item_id, plano_manutencao!inner ( descricao, intervalo_horas, aeronave_id ), manutencoes ( data_inicio, deleted_at )")
    .eq("plano_manutencao.aeronave_id", aeronaveId)
    .order("data", { ascending: false });
  if (error) return [];
  type Exec = { data: string; manutencao_id: string | null; item: string; horas: number; entrada: string | null };
  const execs: Exec[] = (data ?? []).flatMap((e) => {
    const p = e.plano_manutencao as unknown as { descricao: string; intervalo_horas: number | null };
    const m = e.manutencoes as unknown as { data_inicio: string | null; deleted_at: string | null } | null;
    const n = p.descricao.match(REVISAO);
    if (!n) return [];
    return [{ data: e.data, manutencao_id: e.manutencao_id, item: e.plano_item_id, horas: Number(n[1]), entrada: m && !m.deleted_at ? m.data_inicio : null }];
  });
  const curta = (d: string) => fmtData(d).slice(0, 5);

  // Ciclo de cada ida à oficina: a maior revisão feita nela (a de 100 h engloba a de 50 h).
  const ciclos: AtalhoDasHoras[] = [];
  const idas = new Map<string, Exec>();
  for (const e of execs) {
    if (!e.manutencao_id || !e.entrada) continue;
    const atual = idas.get(e.manutencao_id);
    if (!atual || e.horas > atual.horas) idas.set(e.manutencao_id, e);
  }
  for (const e of [...idas.values()].sort((a, b) => b.entrada!.localeCompare(a.entrada!)).slice(0, 4)) {
    const anterior = execs.find((x) => x.item === e.item && x.data < e.entrada! && x.manutencao_id !== e.manutencao_id);
    if (!anterior) continue;
    ciclos.push({ rotulo: `Ciclo da revisão de ${e.horas} h (${curta(anterior.data)} a ${fmtData(e.entrada!)})`, de: anterior.data, ate: e.entrada });
  }

  // Desde a última revisão de cada tipo.
  const desde: AtalhoDasHoras[] = [];
  for (const h of [...new Set(execs.map((e) => e.horas))].sort((a, b) => b - a)) {
    const ultima = execs.find((e) => e.horas === h)!;
    desde.push({ rotulo: `Desde a revisão de ${h} h de ${fmtData(ultima.data)}`, de: ultima.data, ate: null });
  }
  return [...ciclos, ...desde];
}
