import type { VooLinha } from "@/lib/dados/voos";

/**
 * DIAS COM O AVIÃO, POR SÓCIO (01/12/2026), contados pelos voos.
 *
 * Arthur: "vamos fazer a conta também dos dias que o avião ficou disponível
 * para cada sócio" — pelos voos (a agenda só existe desde 23/09 e há voo sem
 * reserva), mostrado no Exportar voos.
 *
 * A regra:
 *   · o avião fica com o sócio do dia em que sai da base até o dia em que volta
 *     (voo de ida e volta num lançamento só: até `data_volta`);
 *   · voo que sai e volta no mesmo dia = 1 dia;
 *   · se o avião passa para outro sócio fora da base, o dia da troca conta para
 *     os dois;
 *   · voo dividido conta o dia para cada sócio da divisão — e a viagem segue
 *     sendo de todos eles quando só um traz o avião de volta;
 *   · voo da sociedade, translado e voo de teste não contam para sócio nenhum
 *     (saem como SOCIEDADE, só para conferência);
 *   · avião ainda fora da base: a conta para no último voo lançado (não corre
 *     até hoje — ele pode estar parado na oficina).
 * Um dia conta uma vez por sócio, mesmo com duas viagens no mesmo dia.
 */

const PARTE_COMUM = new Set(["SOCIEDADE", "TRANSLADO_MANUTENCAO", "VOO_TESTE"]);

export type Estadia = {
  /** Sócios com o avião; vazio = sociedade (translado, teste, uso comum). */
  socios: string[];
  de: string;
  ate: string;
  /** Aeródromos por onde passou, fora a base. */
  lugares: string[];
  /** Como terminou: voltou à base, passou para outro sócio fora dela, ou ainda está fora. */
  fim: "BASE" | "PASSOU" | "FORA";
};

function donos(v: VooLinha): string[] {
  if (v.divisao.length > 0) return [...new Set(v.divisao.map((d) => d.socio_id).filter((s): s is string => Boolean(s)))].sort();
  if (!v.socio_id || PARTE_COMUM.has(v.natureza)) return [];
  return [v.socio_id];
}

const mesmos = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** As idas do avião, em ordem, a partir de TODOS os voos (um filtro cortaria a troca de mãos fora da base). */
export function estadiasDoAviao(voos: VooLinha[], base: string | null): Estadia[] {
  const ordem = [...voos].sort(
    (a, b) =>
      a.data.localeCompare(b.data) ||
      (a.hora_decolagem ?? "99").localeCompare(b.hora_decolagem ?? "99") ||
      (a.horimetro_inicial ?? Infinity) - (b.horimetro_inicial ?? Infinity),
  );
  const naBase = (icao: string | null) => !icao || !base || icao === base;
  const lista: Estadia[] = [];
  let atual: Estadia | null = null;

  const fechar = (ate: string, fim: Estadia["fim"]) => {
    if (atual) lista.push({ ...atual, ate: ate < atual.de ? atual.de : ate, fim });
    atual = null;
  };

  for (const v of ordem) {
    const quem = donos(v);
    // Viagem dividida que um só deles traz de volta continua sendo dos dois.
    const continua = (e: Estadia) => mesmos(e.socios, quem) || (quem.length > 0 && quem.every((s) => e.socios.includes(s)));
    if (atual && !continua(atual)) fechar(v.data, "PASSOU");
    if (!atual) atual = { socios: quem, de: v.data, ate: v.data, lugares: [], fim: "FORA" };
    const e: Estadia = atual;
    for (const l of [v.origem, ...v.escalas, v.destino]) if (l && !naBase(l) && !e.lugares.includes(l)) e.lugares.push(l);
    e.ate = v.data_volta ?? v.data;
    if (naBase(v.destino)) fechar(e.ate, "BASE");
  }
  if (atual) fechar((atual as Estadia).ate, "FORA");
  return lista;
}

/** Quantos dias de `de` a `ate` (inclusive), cortados pelo período do filtro. */
export function diasNoPeriodo(e: Estadia, de?: string, ate?: string): string[] {
  const inicio = de && de > e.de ? de : e.de;
  const fim = ate && ate < e.ate ? ate : e.ate;
  const dias: string[] = [];
  for (let d = new Date(`${inicio}T12:00:00Z`); d.toISOString().slice(0, 10) <= fim; d.setUTCDate(d.getUTCDate() + 1)) dias.push(d.toISOString().slice(0, 10));
  return dias;
}

/** Dias com o avião de cada sócio no período (cada dia uma vez por sócio). */
export function diasPorSocio(estadias: Estadia[], de?: string, ate?: string): Map<string, number> {
  const dias = new Map<string, Set<string>>();
  for (const e of estadias)
    for (const s of e.socios) {
      const conjunto = dias.get(s) ?? new Set<string>();
      for (const d of diasNoPeriodo(e, de, ate)) conjunto.add(d);
      dias.set(s, conjunto);
    }
  return new Map([...dias].map(([s, c]) => [s, c.size]));
}
