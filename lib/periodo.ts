import { data as fmtData } from "@/lib/formato";

/**
 * Filtro de período (De … até) das telas de lista — 06/12/2026, Arthur:
 * "coloca o período em todas as abas que couber". As datas vêm da URL
 * (`?de=AAAA-MM-DD&ate=AAAA-MM-DD`), como nos filtros de Voos e Despesas;
 * a lista é cortada na própria tela (são listas curtas) e os cartões de
 * saldo de hoje continuam olhando tudo.
 */
export type Periodo = { de: string | null; ate: string | null };

const DATA = /^\d{4}-\d{2}-\d{2}$/;

export function lerPeriodo(busca: { de?: string; ate?: string }): Periodo {
  let de = busca.de && DATA.test(busca.de) ? busca.de : null;
  let ate = busca.ate && DATA.test(busca.ate) ? busca.ate : null;
  if (de && ate && de > ate) [de, ate] = [ate, de];
  return { de, ate };
}

export const temPeriodo = (p: Periodo) => Boolean(p.de || p.ate);

/** A data (AAAA-MM-DD, ou com hora) está dentro do período? Sem data, só passa sem filtro. */
export function noPeriodo(data: string | null | undefined, p: Periodo): boolean {
  if (!temPeriodo(p)) return true;
  if (!data) return false;
  const d = data.slice(0, 10);
  return (!p.de || d >= p.de) && (!p.ate || d <= p.ate);
}

/** "de 01/10/2026 a 30/11/2026", "desde 01/10/2026", "até 30/11/2026" ou null. */
export function rotuloPeriodo(p: Periodo): string | null {
  if (p.de && p.ate) return `de ${fmtData(p.de)} a ${fmtData(p.ate)}`;
  if (p.de) return `desde ${fmtData(p.de)}`;
  if (p.ate) return `até ${fmtData(p.ate)}`;
  return null;
}

/** Os dois campos para a barra de filtros. */
export const camposPeriodo = (p: Periodo) =>
  [
    { nome: "de", rotulo: "De", tipo: "date" as const, valor: p.de ?? undefined },
    { nome: "ate", rotulo: "Até", tipo: "date" as const, valor: p.ate ?? undefined },
  ];

/** Repassa o período para um link (exportar, por exemplo). */
export function consultaPeriodo(p: Periodo, extra: Record<string, string | undefined> = {}): string {
  const q = new URLSearchParams();
  if (p.de) q.set("de", p.de);
  if (p.ate) q.set("ate", p.ate);
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v);
  return q.toString();
}
