import "server-only";

import ExcelJS from "exceljs";

import { DATA_BR, DECIMAL_1, adicionarTotal, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import type { FiltroVoos, VooLinha } from "@/lib/dados/voos";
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
 * Aba 1 no layout da aba HORIMETRO da planilha antiga, com as colunas novas.
 * O PDF sai da mesma planilha (lib/pdf/planilha.ts).
 */

const PARTE_COMUM = new Set(["SOCIEDADE", "TRANSLADO_MANUTENCAO", "VOO_TESTE"]);

type Socio = { id: string; apelido: string };

const umDecimo = (n: number) => Math.round(n * 10) / 10;
const br = (iso: string) => iso.split("-").reverse().join("/");

/** De onde vêm as horas do sócio neste voo. */
function origemDaParte(v: VooLinha, socioId: string): "PROPRIO" | "COMUM" | "DIVIDIDO" {
  if (v.divisao.length > 0) return "DIVIDIDO";
  if (v.socio_id === socioId) return "PROPRIO";
  return v.socio_id === null || PARTE_COMUM.has(v.natureza) ? "COMUM" : "PROPRIO";
}

/**
 * `paraPdf`: o papel não comporta as 20 colunas do Excel — data e nome
 * quebravam em duas linhas. Sai sem combustível, pousos e observação, com
 * cabeçalhos curtos; o Excel continua completo.
 */
export function planilhaDosVoos(voos: VooLinha[], socios: Socio[], filtro: FiltroVoos, paraPdf = false) {
  const doSocio = filtro.socio && filtro.socio !== "SOCIEDADE" ? socios.find((s) => s.id === filtro.socio) ?? null : null;
  // Uma coluna por sócio que aparece nos voos; com um sócio escolhido, só a dele.
  const colunasSocio = doSocio
    ? [doSocio]
    : socios.filter((s) => voos.some((v) => (v.partes[s.id] ?? 0) > 0 || v.socio_id === s.id)).sort((a, b) => a.apelido.localeCompare(b.apelido, "pt-BR"));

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
    { header: paraPdf ? "HORAS" : "HORAS DO VOO", key: "horas", width: 13, style: { numFmt: DECIMAL_1 } },
    ...colunasSocio.map((s) => ({ header: doSocio ? `PARTE DE ${s.apelido}` : s.apelido, key: `s_${s.id}`, width: Math.max(12, s.apelido.length + 4), style: { numFmt: DECIMAL_1 } })),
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
  const antesDasHoras = colunas.findIndex((c) => c.key === "horas");
  ws.columns = colunas;
  formatarCabecalho(ws, colunas.length);

  const ordem = [...voos].reverse();
  for (const v of ordem) {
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
    for (const s of colunasSocio) linha[`s_${s.id}`] = v.partes[s.id] ?? null;
    ws.addRow(linha);
  }
  const totalHoras = umDecimo(voos.reduce((t, v) => t + v.horas, 0));
  const totalPorSocio = colunasSocio.map((s) => umDecimo(voos.reduce((t, v) => t + (v.partes[s.id] ?? 0), 0)));
  adicionarTotal(ws, ["TOTAL", ...Array(antesDasHoras - 1).fill(null), totalHoras, ...totalPorSocio]);

  // ── Aba 2: o resumo por sócio ──────────────────────────────────────────
  const rs = wb.addWorksheet("RESUMO POR SÓCIO");
  const colunasResumo: Partial<ExcelJS.Column>[] = [
    { header: "SÓCIO", key: "socio", width: 16 },
    { header: "VOOS POR CONTA DELE", key: "nproprios", width: 20 },
    { header: "HORAS POR CONTA DELE", key: "proprios", width: 21, style: { numFmt: DECIMAL_1 } },
    { header: "PARTE NOS VOOS DA SOCIEDADE / TRANSLADO / TESTE", key: "comum", width: 30, style: { numFmt: DECIMAL_1 } },
    { header: "PARTE NOS VOOS DIVIDIDOS", key: "dividido", width: 24, style: { numFmt: DECIMAL_1 } },
    { header: "TOTAL DE HORAS", key: "total", width: 15, style: { numFmt: DECIMAL_1 } },
    ...(doSocio ? [] : [{ header: "% DO TOTAL", key: "pct", width: 12, style: { numFmt: "0.0%" } }]),
  ];
  rs.columns = colunasResumo;
  formatarCabecalho(rs, colunasResumo.length);
  const somaPartes = totalPorSocio.reduce((t, h) => t + h, 0);
  const soma = { nproprios: 0, proprios: 0, comum: 0, dividido: 0, total: 0 };
  for (const s of colunasSocio) {
    const r = { nproprios: 0, proprios: 0, comum: 0, dividido: 0, total: 0 };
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
      ...(doSocio ? {} : { pct: somaPartes > 0 ? r.total / somaPartes : 0 }),
    });
  }
  adicionarTotal(rs, ["TOTAL", soma.nproprios, umDecimo(soma.proprios), umDecimo(soma.comum), umDecimo(soma.dividido), umDecimo(soma.total), ...(doSocio ? [] : [somaPartes > 0 ? 1 : 0])]);

  // ── Nome e o que foi filtrado (vai no título e no papel) ───────────────
  const periodo = filtro.de && filtro.ate ? `${br(filtro.de)} a ${br(filtro.ate)}` : filtro.de ? `desde ${br(filtro.de)}` : filtro.ate ? `até ${br(filtro.ate)}` : "todo o período";
  const quem = doSocio ? (filtro.soPorConta ? `${doSocio.apelido} (só os voos por conta dele)` : `${doSocio.apelido} (voos em que tem parte, como no Fechamento)`) : filtro.socio === "SOCIEDADE" ? "voos por conta da sociedade" : "todos os sócios";
  const subtitulos = [
    `Sócio: ${quem} · Período: ${periodo}${filtro.natureza ? ` · ${ROTULO_NATUREZA[filtro.natureza as keyof typeof ROTULO_NATUREZA] ?? filtro.natureza}` : ""}`,
    `${voos.length} voo${voos.length === 1 ? "" : "s"} · ${String(totalHoras).replace(".", ",")} h de voo${doSocio ? ` · parte de ${doSocio.apelido}: ${String(totalPorSocio[0] ?? 0).replace(".", ",")} h` : ""}`,
  ];
  const assunto = ["VOOS PP-ZNM", doSocio?.apelido ?? (filtro.socio === "SOCIEDADE" ? "SOCIEDADE" : null), filtro.de || filtro.ate ? periodo.replace(/\//g, "-") : null].filter(Boolean).join(" - ");

  return { wb, nome: nomeArquivo(assunto), subtitulos };
}
