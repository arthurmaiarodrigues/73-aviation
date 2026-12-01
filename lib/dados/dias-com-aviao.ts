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
 *   · se o avião passa para outro sócio fora da base, a ida de quem entregou
 *     termina no dia do último voo dele; troca no mesmo dia conta para os dois;
 *   · voo dividido conta o dia para cada sócio da divisão — e a viagem segue
 *     sendo de todos eles quando só um traz o avião de volta;
 *   · voo da sociedade, translado e voo de teste não contam para sócio nenhum
 *     (saem como SOCIEDADE, só para conferência);
 *   · avião ainda fora da base: a conta para no último voo lançado (não corre
 *     até hoje — ele pode estar parado na oficina).
 * Um dia conta uma vez por sócio, mesmo com duas viagens no mesmo dia.
 */

const PARTE_COMUM = new Set(["SOCIEDADE", "TRANSLADO_MANUTENCAO", "VOO_TESTE"]);

/**
 * Onde o avião ficava antes da base atual (aeronaves.base_icao). Na sociedade
 * anterior (planilhas de março a maio/2026, importadas em 01/12/2026) a base
 * era o Fly Club (SWFH); o "translado base Teixeira" de 30/05/2026 trouxe o
 * avião para SNTF. Sem isso, toda ida daquela época ficaria "fora da base".
 */
const BASES_ANTERIORES: { ate: string; icao: string }[] = [{ ate: "2026-05-29", icao: "SWFH" }];

function baseEm(data: string, atual: string | null): string | null {
  return BASES_ANTERIORES.find((b) => data <= b.ate)?.icao ?? atual;
}

export type Estadia = {
  /** Sócios com o avião; vazio = sociedade (translado, teste, uso comum). */
  socios: string[];
  de: string;
  ate: string;
  /** Aeródromos por onde passou, fora a base. */
  lugares: string[];
  /** Como terminou: voltou à base, passou para outro sócio fora dela, ou ainda está fora. */
  fim: "BASE" | "PASSOU" | "FORA";
  /** Os voos desta ida, em ordem, com os sócios de cada um. */
  voos: { id: string; data: string; donos: string[] }[];
};

function donos(v: VooLinha): string[] {
  // Voo da sociedade, translado e teste não dão dia a ninguém, mesmo dividido (a entrega do avião em março/2026).
  if (PARTE_COMUM.has(v.natureza)) return [];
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
  const naBase = (icao: string | null, data: string) => {
    const aqui = baseEm(data, base);
    return !icao || !aqui || icao === aqui;
  };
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
    // Troca de mãos fora da base: a ida de quem entregou termina no dia do último voo dele (os dias do avião
    // parado esperando o próximo não são de ninguém). No mesmo dia, o dia conta para os dois.
    if (atual && !continua(atual)) fechar((atual as Estadia).ate, "PASSOU");
    if (!atual) atual = { socios: quem, de: v.data, ate: v.data, lugares: [], fim: "FORA", voos: [] };
    const e: Estadia = atual;
    e.voos.push({ id: v.id, data: v.data, donos: quem });
    for (const l of [v.origem, ...v.escalas, v.destino]) if (l && !naBase(l, v.data) && !e.lugares.includes(l)) e.lugares.push(l);
    e.ate = v.data_volta ?? v.data;
    // Voo sem destino (ainda no ar, lançado só a decolagem) não traz o avião de volta.
    if (v.destino && naBase(v.destino, e.ate)) fechar(e.ate, "BASE");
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

/**
 * Os dias de cada sócio repartidos pelos voos dele — "os dias unitários em
 * cada voo e a soma no final, igual às horas" (Arthur, 01/12). Cada dia com o
 * avião vai para UM voo do sócio: o primeiro voo dele naquele dia ou, nos dias
 * parado fora da base, o último voo dele antes do dia. Segunda perna no mesmo
 * dia fica com 0. Com período no filtro, só os dias dentro dele, e sempre num
 * voo que também está dentro (para a soma da lista bater). Devolve
 * voo → sócio → dias.
 */
export function diasPorVoo(estadias: Estadia[], de?: string, ate?: string): Map<string, Map<string, number>> {
  const porVoo = new Map<string, Map<string, number>>();
  const vistos = new Map<string, Set<string>>();
  for (const e of estadias)
    for (const s of e.socios) {
      const meus = e.voos.filter((v) => v.donos.includes(s));
      const dentro = meus.filter((v) => (!de || v.data >= de) && (!ate || v.data <= ate));
      // Sem voo dele dentro do período, os dias não têm linha onde entrar na lista (antes caíam num voo de fora).
      const candidatos = de || ate ? dentro : meus;
      if (!candidatos.length) continue;
      const ja = vistos.get(s) ?? new Set<string>();
      vistos.set(s, ja);
      for (const d of diasNoPeriodo(e, de, ate)) {
        if (ja.has(d)) continue;
        ja.add(d);
        const alvo = candidatos.find((v) => v.data === d) ?? candidatos.filter((v) => v.data < d).at(-1) ?? candidatos[0];
        const doVoo = porVoo.get(alvo.id) ?? new Map<string, number>();
        doVoo.set(s, (doVoo.get(s) ?? 0) + 1);
        porVoo.set(alvo.id, doVoo);
      }
    }
  return porVoo;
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
