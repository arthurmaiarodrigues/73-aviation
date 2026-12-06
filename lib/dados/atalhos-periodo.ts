import "server-only";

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
