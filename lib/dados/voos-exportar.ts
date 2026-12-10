import "server-only";

import ExcelJS from "exceljs";

import { DATA_BR, DECIMAL_1, adicionarTotal, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { diasPorVoo, type Estadia } from "@/lib/dados/dias-com-aviao";
import { sociosDoFiltro, type FiltroVoos, type VooLinha } from "@/lib/dados/voos";
import { ROTULO_NATUREZA } from "@/lib/tipos";

/**
 * A EXPORTAÇÃO DOS VOOS (01/12/2026), EM EXCEL OU PDF.
 *
 * Arthur: "uma área de exportação dos voos com os filtros de sócio, data, mês,
 * e exportar em PDF e Excel, assim como está funcionando no aplicativo da AMR".
 * Ele tinha somado as horas pela lista de Voos e elas não batiam com o
 * Fechamento: a lista mostrava só os voos POR CONTA do sócio, e o Fechamento
 * conta também a parte dele nos voos da sociedade, translados, voos de teste e
 * voos divididos. Aqui cada voo traz uma coluna por sócio com a parte de cada
 * um (v_voo_socio, a mesma conta do Fechamento), e a aba RESUMO separa de onde
 * vêm as horas de cada sócio.
 *
 * AGRUPAR (mesmo dia): "agrupar por sócio, por mês, os dois, para facilitar na
 * hora de apresentar". Cada grupo tem um título (linha em negrito só com o
 * texto na 1ª célula) e um subtotal (linha em negrito com números) — é assim
 * que lib/pdf/planilha.ts reconhece e desenha os dois no PDF.
 *   · por sócio: os voos em que ele tem parte, com a coluna PARTE DO SÓCIO
 *     (um voo dividido aparece no grupo de cada um, com a parte de cada um);
 *   · por mês: os voos do mês, com a coluna de cada sócio, e a aba RESUMO POR
 *     MÊS (mês × sócio);
 *   · sócio e mês: um grupo para cada sócio em cada mês, o total do sócio
 *     depois dos meses dele, e a aba RESUMO POR MÊS.
 * Depois de ver o primeiro PDF ("ficou confuso, deixa somente a parte do
 * sócio, e separa os agrupamentos por página"): agrupado por sócio sai SÓ a
 * coluna da parte dele — as horas do voo inteiro ao lado confundiam —, e cada
 * grupo de cima (o sócio; no "por mês", o mês) começa numa página nova
 * (quebra de página da planilha, que o PDF respeita).
 *
 * DIAS COM O AVIÃO (mesmo dia): contados pelos voos (lib/dados/dias-com-aviao.ts)
 * e mostrados JUNTO DAS HORAS — "anexo dos dias voados, juntamente com o
 * fechamento das horas, nos relatórios agrupados; e no total de horas, o total
 * de dias, sem usar essa planilha unitária":
 *   · por sócio / sócio e mês: coluna DIAS ao lado da PARTE DO SÓCIO, com os
 *     dias de cada voo e a soma nos totais, igual às horas (diasPorVoo);
 *   · por mês / sem agrupar: depois do total de horas de cada mês, a linha
 *     "DIAS COM O AVIÃO" com os dias de cada sócio na coluna dele, e no pé o
 *     total de dias do período;
 *   · resumo por sócio (coluna DIAS COM O AVIÃO) e resumo por mês (dias de cada
 *     sócio no mês).
 *
 * UM OU MAIS SÓCIOS (10/12/2026): a janela marca quantos quiser. Saem os voos em
 * que qualquer um deles tem parte, só com as colunas, grupos e resumos deles.
 *
 * Aba 1 no layout da aba HORIMETRO da planilha antiga, com as colunas novas.
 * O PDF sai da mesma planilha (lib/pdf/planilha.ts).
 */

export type Agrupar = "" | "SOCIO" | "MES" | "SOCIO_MES";
export const AGRUPAMENTOS: Agrupar[] = ["", "SOCIO", "MES", "SOCIO_MES"];

const PARTE_COMUM = new Set(["SOCIEDADE", "TRANSLADO_MANUTENCAO", "VOO_TESTE"]);
const MESES = ["JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"];

/** Faixa do título do grupo (laranja-100) e do subtotal (areia-200), como no app. */
const COR_GRUPO = "FFFBE4D2";
const COR_SUBTOTAL = "FFE9E3D9";

type Socio = { id: string; apelido: string };

const umDecimo = (n: number) => Math.round(n * 10) / 10;
const br = (iso: string) => iso.split("-").reverse().join("/");
const nomeDoMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]}/${mes.slice(0, 4)}`;

/** De onde vêm as horas do sócio neste voo. */
function origemDaParte(v: VooLinha, socioId: string): "PROPRIO" | "COMUM" | "DIVIDIDO" {
  if (v.divisao.length > 0) return "DIVIDIDO";
  if (v.socio_id === socioId) return "PROPRIO";
  return v.socio_id === null || PARTE_COMUM.has(v.natureza) ? "COMUM" : "PROPRIO";
}

/** Agrupa mantendo a ordem em que as chaves aparecem. */
function agruparPor<T>(lista: T[], chave: (x: T) => string): [string, T[]][] {
  const grupos = new Map<string, T[]>();
  for (const x of lista) {
    const k = chave(x);
    grupos.set(k, [...(grupos.get(k) ?? []), x]);
  }
  return [...grupos.entries()];
}

function pintar(linha: ExcelJS.Row, colunas: number, cor: string) {
  linha.font = { bold: true };
  for (let c = 1; c <= colunas; c++) linha.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: cor } };
}

/**
 * `paraPdf`: o papel não comporta as 20 colunas do Excel — data e nome
 * quebravam em duas linhas. Sai sem combustível, pousos e observação, com
 * cabeçalhos curtos; o Excel continua completo.
 */
export function planilhaDosVoos(lidos: VooLinha[], socios: Socio[], filtro: FiltroVoos, paraPdf = false, agrupar: Agrupar = "", estadias: Estadia[] = []) {
  const ids = sociosDoFiltro(filtro);
  const escolhidos = socios.filter((s) => ids.includes(s.id)).sort((a, b) => a.apelido.localeCompare(b.apelido, "pt-BR"));
  // "Só os por conta deles": cada voo conta só para o sócio em cujo nome foi lançado (com vários
  // marcados, o voo dividido de um não pode entrar também no total do outro).
  const soDoDono = Boolean(filtro.soPorConta) && escolhidos.length > 0;
  const voos = soDoDono ? lidos.map((v) => ({ ...v, partes: Object.fromEntries(Object.entries(v.partes).filter(([id]) => id === v.socio_id)) })) : lidos;
  const porVoo = diasPorVoo(estadias, filtro.de, filtro.ate);
  const diasDoVoo = (v: VooLinha, s: Socio) => (soDoDono && v.socio_id !== s.id ? 0 : (porVoo.get(v.id)?.get(s.id) ?? 0));
  /** Dias de um sócio numa lista de voos: a soma dos dias de cada voo, como as horas. */
  const somaDias = (lista: VooLinha[], s: Socio) => lista.reduce((n, v) => n + diasDoVoo(v, s), 0);
  const diasDaLista = (lista: VooLinha[]) => new Map(socios.map((s) => [s.id, somaDias(lista, s)]));
  const doSocio = escolhidos.length === 1 ? escolhidos[0] : null;
  const varios = escolhidos.length > 1;
  const nomes = escolhidos.map((s) => s.apelido).join(", ").replace(/, ([^,]*)$/, " e $1");
  // Os sócios que aparecem nos voos; com sócios escolhidos, só eles.
  const sociosDosVoos = escolhidos.length > 0
    ? escolhidos
    : socios.filter((s) => voos.some((v) => (v.partes[s.id] ?? 0) > 0 || v.socio_id === s.id)).sort((a, b) => a.apelido.localeCompare(b.apelido, "pt-BR"));
  const porSocio = agrupar === "SOCIO" || agrupar === "SOCIO_MES";
  const porMes = agrupar === "MES" || agrupar === "SOCIO_MES";
  // Agrupado por sócio, cada linha é a parte de UM sócio: uma coluna só. Senão, uma coluna por sócio.
  const colunasSocio = porSocio ? [] : sociosDosVoos;
  const doVoo = (v: VooLinha, s: Socio) => (v.partes[s.id] ?? 0) > 0 || v.socio_id === s.id;

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";

  // ── Aba 1: os voos ──────────────────────────────────────────────────────
  const ws = wb.addWorksheet("VOOS");
  const colunas: Partial<ExcelJS.Column>[] = [
    { header: "DATA", key: "data", width: 12, style: { numFmt: DATA_BR } },
    { header: paraPdf ? "SÓCIO" : "POR CONTA DE", key: "socio", width: 16 },
    ...(paraPdf
      ? [{ header: "TRECHO", key: "trecho", width: 24 }]
      : [
          { header: "ORIGEM", key: "origem", width: 9 },
          { header: "ESCALAS", key: "escalas", width: 14 },
          { header: "DESTINO", key: "destino", width: 9 },
        ]),
    { header: paraPdf ? "DECOL." : "DECOLAGEM", key: "decolagem", width: 11 },
    { header: "POUSO", key: "pouso", width: 9 },
    { header: paraPdf ? "HORÍM. INI." : "HORÍMETRO INICIAL", key: "hi", width: 18, style: { numFmt: DECIMAL_1 } },
    { header: paraPdf ? "HORÍM. FIM" : "HORÍMETRO FINAL", key: "hf", width: 17, style: { numFmt: DECIMAL_1 } },
    ...(porSocio ? [] : [{ header: paraPdf ? "HORAS" : "HORAS DO VOO", key: "horas", width: 13, style: { numFmt: DECIMAL_1 } }]),
    ...(porSocio
      ? [
          { header: doSocio ? `PARTE DE ${doSocio.apelido}` : "PARTE DO SÓCIO", key: "parte", width: 16, style: { numFmt: DECIMAL_1 } },
          // Os dias com o avião de cada voo (cada dia num voo só) e a soma nos totais.
          { header: "DIAS", key: "dias", width: 7 },
        ]
      : colunasSocio.map((s) => ({ header: doSocio ? `PARTE DE ${s.apelido}` : s.apelido, key: `s_${s.id}`, width: Math.max(12, s.apelido.length + 4), style: { numFmt: DECIMAL_1 } }))),
    ...(paraPdf
      ? []
      : [
          { header: "COMBUSTÍVEL INICIAL (L)", key: "ci", width: 22, style: { numFmt: DECIMAL_1 } },
          { header: "COMBUSTÍVEL FINAL (L)", key: "cf", width: 21, style: { numFmt: DECIMAL_1 } },
          { header: "POUSOS", key: "pousos", width: 9 },
        ]),
    { header: "NATUREZA", key: "natureza", width: 22 },
    { header: "PILOTO", key: "piloto", width: 18 },
    { header: "SITUAÇÃO", key: "situacao", width: 18 },
    ...(paraPdf ? [] : [{ header: "OBSERVAÇÃO", key: "obs", width: 40 }]),
  ];
  // Onde começam os números: as horas do voo, ou a parte do sócio quando agrupado por sócio.
  const antesDasHoras = colunas.findIndex((c) => c.key === "horas" || c.key === "parte");
  ws.columns = colunas;
  formatarCabecalho(ws, colunas.length);

  function linhaDoVoo(v: VooLinha, de?: Socio) {
    const linha: Record<string, unknown> = {
      data: dataExcel(v.data),
      socio: v.divisao.length > 0 ? "DIVIDIDO" : (v.socio ?? "SOCIEDADE"),
      origem: v.origem ?? "",
      escalas: v.escalas.join(" "),
      destino: v.destino ?? "",
      trecho: v.origem || v.destino ? [v.origem ?? "?", ...v.escalas, v.destino ?? "?"].join(" > ") : "",
      decolagem: v.hora_decolagem ?? "",
      pouso: v.hora_pouso ?? "",
      hi: v.horimetro_inicial,
      hf: v.horimetro_final,
      horas: v.horas,
      ci: v.combustivel_inicial_l,
      cf: v.combustivel_final_l,
      pousos: v.pousos,
      natureza: ROTULO_NATUREZA[v.natureza].toUpperCase(),
      piloto: v.piloto ?? "",
      situacao: paraPdf && v.status === "CONFIRMADO" && !v.pendente_horimetro ? "OK" : v.horimetro_final === null && v.horimetro_inicial !== null && !v.hora_pouso ? "EM VOO" : v.pendente_horimetro ? "HORÍMETRO PENDENTE" : v.status,
      obs: v.observacao ?? "",
    };
    if (de) {
      linha.parte = v.partes[de.id] ?? 0;
      linha.dias = diasDoVoo(v, de);
    }
    for (const s of colunasSocio) linha[`s_${s.id}`] = v.partes[s.id] ?? null;
    ws.addRow(linha);
  }

  const somaHoras = (lista: VooLinha[]) => umDecimo(lista.reduce((t, v) => t + v.horas, 0));
  const somaParte = (lista: VooLinha[], s: Socio) => umDecimo(lista.reduce((t, v) => t + (v.partes[s.id] ?? 0), 0));
  const vazias = () => Array(antesDasHoras - 1).fill(null);

  function grupo(titulo: string) {
    pintar(ws.addRow([titulo]), colunas.length, COR_GRUPO);
  }
  function subtotal(rotulo: string, lista: VooLinha[], de?: Socio, diasDele?: number) {
    const valores = de ? [somaParte(lista, de), diasDele ?? null] : [somaHoras(lista), ...colunasSocio.map((s) => somaParte(lista, s))];
    pintar(ws.addRow([rotulo, ...vazias(), ...valores]), colunas.length, COR_SUBTOTAL);
  }
  /** Dias de cada sócio na coluna dele (horas em branco), em número inteiro. */
  function valoresDeDias(porSocioId: Map<string, number>) {
    return [null, ...colunasSocio.map((s) => porSocioId.get(s.id) ?? 0)];
  }
  function inteiros(linha: ExcelJS.Row) {
    linha.eachCell((c) => {
      if (typeof c.value === "number") c.numFmt = "0";
    });
  }
  function linhaDeDias(rotulo: string, porSocioId: Map<string, number>) {
    const linha = ws.addRow([rotulo, ...vazias(), ...valoresDeDias(porSocioId)]);
    pintar(linha, colunas.length, COR_SUBTOTAL);
    inteiros(linha);
  }

  /** Cada grupo de cima numa página: quebra depois da última linha já escrita. */
  function paginaNova() {
    if (ws.rowCount > 1) ws.lastRow?.addPageBreak();
  }

  const ordem = [...voos].reverse(); // do mais antigo ao mais novo
  const mesDe = (v: VooLinha) => v.data.slice(0, 7);
  if (porSocio) {
    for (const s of sociosDosVoos) {
      paginaNova();
      const dele = ordem.filter((v) => doVoo(v, s));
      if (porMes) {
        // Uma faixa só (o sócio) e, no fim de cada mês, a linha com o total do mês. Faixa + subtotal
        // para cada mês ficava "embolado" (Arthur, 01/12): meses de um voo só viravam três linhas.
        grupo(s.apelido);
        for (const [mes, doMes] of agruparPor(dele, mesDe)) {
          for (const v of doMes) linhaDoVoo(v, s);
          subtotal(`${nomeDoMes(mes)} — ${doMes.length} VOO${doMes.length === 1 ? "" : "S"}`, doMes, s, somaDias(doMes, s));
        }
        subtotal(`TOTAL DE ${s.apelido} NO PERÍODO`, dele, s, somaDias(dele, s));
      } else {
        grupo(s.apelido);
        for (const v of dele) linhaDoVoo(v, s);
        subtotal(`TOTAL DE ${s.apelido}`, dele, s, somaDias(dele, s));
      }
    }
  } else if (porMes) {
    for (const [mes, doMes] of agruparPor(ordem, mesDe)) {
      paginaNova();
      grupo(nomeDoMes(mes));
      for (const v of doMes) linhaDoVoo(v);
      subtotal(`TOTAL DE ${nomeDoMes(mes)}`, doMes);
      linhaDeDias(`DIAS COM O AVIÃO EM ${nomeDoMes(mes)}`, diasDaLista(doMes));
    }
  } else {
    for (const v of ordem) linhaDoVoo(v);
  }

  const totalHoras = somaHoras(voos);
  const totalPorSocio = sociosDosVoos.map((s) => somaParte(voos, s));
  const somaPartes = umDecimo(totalPorSocio.reduce((t, h) => t + h, 0));
  // Agrupado por sócio, o pé é a soma das partes de todos (= as horas voadas, cada voo uma vez).
  const dias = diasDaLista(voos);
  const diasDeTodos = sociosDosVoos.reduce((n, s) => n + (dias.get(s.id) ?? 0), 0);
  if (porSocio) adicionarTotal(ws, [varios ? `TOTAL GERAL — ${nomes}` : "TOTAL GERAL — TODOS OS SÓCIOS", ...vazias(), somaPartes, diasDeTodos]);
  else {
    // O total de horas e, por último (é o pé do PDF), os dias de cada sócio no período.
    adicionarTotal(ws, ["TOTAL DE HORAS", ...vazias(), totalHoras, ...totalPorSocio]);
    inteiros(adicionarTotal(ws, ["DIAS COM O AVIÃO", ...vazias(), ...valoresDeDias(dias)]));
  }

  // ── Aba 2: o resumo por sócio ──────────────────────────────────────────
  const rs = wb.addWorksheet("RESUMO POR SÓCIO");
  const colunasResumo: Partial<ExcelJS.Column>[] = [
    { header: "SÓCIO", key: "socio", width: 16 },
    { header: "VOOS POR CONTA DELE", key: "nproprios", width: 20 },
    { header: "HORAS POR CONTA DELE", key: "proprios", width: 21, style: { numFmt: DECIMAL_1 } },
    { header: paraPdf ? "PARTE NOS VOOS COMUNS" : "PARTE NOS VOOS DA SOCIEDADE / TRANSLADO / TESTE", key: "comum", width: 30, style: { numFmt: DECIMAL_1 } },
    { header: "PARTE NOS VOOS DIVIDIDOS", key: "dividido", width: 24, style: { numFmt: DECIMAL_1 } },
    { header: "TOTAL DE HORAS", key: "total", width: 15, style: { numFmt: DECIMAL_1 } },
    { header: "DIAS COM O AVIÃO", key: "dias", width: 17 },
    ...(doSocio ? [] : [{ header: varios ? "% ENTRE OS MARCADOS" : "% DO TOTAL", key: "pct", width: 12, style: { numFmt: "0.0%" } }]),
  ];
  rs.columns = colunasResumo;
  formatarCabecalho(rs, colunasResumo.length);
  const soma = { nproprios: 0, proprios: 0, comum: 0, dividido: 0, total: 0, dias: 0 };
  for (const s of sociosDosVoos) {
    const r = { nproprios: 0, proprios: 0, comum: 0, dividido: 0, total: 0, dias: dias.get(s.id) ?? 0 };
    for (const v of voos) {
      const h = v.partes[s.id] ?? 0;
      const de = origemDaParte(v, s.id);
      if (de === "PROPRIO" && v.socio_id === s.id) {
        r.nproprios += 1;
        r.proprios += h;
      } else if (de === "COMUM") r.comum += h;
      else if (de === "DIVIDIDO") r.dividido += h;
      r.total += h;
    }
    for (const k of Object.keys(soma) as (keyof typeof soma)[]) soma[k] += r[k];
    rs.addRow({
      socio: s.apelido,
      nproprios: r.nproprios,
      proprios: umDecimo(r.proprios),
      comum: umDecimo(r.comum),
      dividido: umDecimo(r.dividido),
      total: umDecimo(r.total),
      dias: r.dias,
      ...(doSocio ? {} : { pct: somaPartes > 0 ? r.total / somaPartes : 0 }),
    });
  }
  adicionarTotal(rs, ["TOTAL", soma.nproprios, umDecimo(soma.proprios), umDecimo(soma.comum), umDecimo(soma.dividido), umDecimo(soma.total), soma.dias, ...(doSocio ? [] : [somaPartes > 0 ? 1 : 0])]);

  // ── Aba 3 (agrupado por mês): mês × sócio ──────────────────────────────
  if (porMes) {
    const rm = wb.addWorksheet("RESUMO POR MÊS");
    const colunasMes: Partial<ExcelJS.Column>[] = [
      { header: "MÊS", key: "mes", width: 16 },
      { header: "VOOS", key: "voos", width: 8 },
      { header: "HORAS DE VOO", key: "horas", width: 14, style: { numFmt: DECIMAL_1 } },
      ...sociosDosVoos.map((s) => ({ header: doSocio ? `PARTE DE ${s.apelido}` : `${s.apelido} (H)`, key: `s_${s.id}`, width: Math.max(12, s.apelido.length + 6), style: { numFmt: DECIMAL_1 } })),
      ...sociosDosVoos.map((s) => ({ header: `${s.apelido} (DIAS)`, key: `d_${s.id}`, width: Math.max(10, s.apelido.length + 8) })),
    ];
    rm.columns = colunasMes;
    formatarCabecalho(rm, colunasMes.length);
    for (const [mes, doMes] of agruparPor(ordem, mesDe)) {
      const linha: Record<string, unknown> = { mes: nomeDoMes(mes), voos: doMes.length, horas: somaHoras(doMes) };
      const diasMes = diasDaLista(doMes);
      for (const s of sociosDosVoos) {
        linha[`s_${s.id}`] = somaParte(doMes, s);
        linha[`d_${s.id}`] = diasMes.get(s.id) ?? 0;
      }
      rm.addRow(linha);
    }
    adicionarTotal(rm, ["TOTAL", voos.length, totalHoras, ...totalPorSocio, ...sociosDosVoos.map((s) => dias.get(s.id) ?? 0)]);
  }

  // ── Nome e o que foi filtrado (vai no título e no papel) ───────────────
  const periodo = filtro.de && filtro.ate ? `${br(filtro.de)} a ${br(filtro.ate)}` : filtro.de ? `desde ${br(filtro.de)}` : filtro.ate ? `até ${br(filtro.ate)}` : "todo o período";
  const quem = varios ? `${nomes} (${filtro.soPorConta ? "só os voos por conta deles" : "voos em que têm parte, como no Fechamento"})` : doSocio ? (filtro.soPorConta ? `${doSocio.apelido} (só os voos por conta dele)` : `${doSocio.apelido} (voos em que tem parte, como no Fechamento)`) : filtro.socio === "SOCIEDADE" ? "voos por conta da sociedade" : "todos os sócios";
  const comoAgrupa = { "": "", SOCIO: "agrupado por sócio", MES: "agrupado por mês", SOCIO_MES: "agrupado por sócio e mês" }[agrupar];
  const subtitulos = [
    `Sócio: ${quem} · Período: ${periodo}${filtro.natureza ? ` · ${ROTULO_NATUREZA[filtro.natureza as keyof typeof ROTULO_NATUREZA] ?? filtro.natureza}` : ""}${comoAgrupa ? ` · ${comoAgrupa}` : ""}`,
    `${voos.length} voo${voos.length === 1 ? "" : "s"} · ${String(totalHoras).replace(".", ",")} h de voo${doSocio ? ` · parte de ${doSocio.apelido}: ${String(totalPorSocio[0] ?? 0).replace(".", ",")} h` : ""}${varios ? ` · ${sociosDosVoos.map((s, i) => `parte de ${s.apelido}: ${String(totalPorSocio[i]).replace(".", ",")} h`).join(" · ")}` : ""}`,
  ];
  const assunto = [
    "VOOS PP-ZNM",
    varios ? escolhidos.map((s) => s.apelido).join(" ") : doSocio?.apelido ?? (filtro.socio === "SOCIEDADE" ? "SOCIEDADE" : null),
    filtro.de || filtro.ate ? periodo.replace(/\//g, "-") : null,
    comoAgrupa ? comoAgrupa.replace("agrupado ", "").toUpperCase() : null,
  ]
    .filter(Boolean)
    .join(" - ");

  return { wb, nome: nomeArquivo(assunto), subtitulos };
}
