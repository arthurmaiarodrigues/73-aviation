import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { aeronaveAtiva } from "@/lib/dados/cadastros";
import { ROTULO_GRAVIDADE, listarAnotacoes } from "@/lib/dados/anotacoes";
import { ultimoHorimetro } from "@/lib/dados/voos";
import { DATA_BR, DECIMAL_1, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { horimetro as fmtHorimetro } from "@/lib/formato";
import { lerPeriodo, noPeriodo, rotuloPeriodo } from "@/lib/periodo";

export const runtime = "nodejs";

/**
 * Anotações em Excel ou PDF (06/12/2026, "coloca o PDF em todos"): a lista
 * para levar à oficina (as abertas, mais graves primeiro) e o histórico das
 * resolvidas no período. Sem valores: todo perfil logado exporta.
 */
export async function GET(request: Request) {
  const busca = new URL(request.url).searchParams;
  const periodo = lerPeriodo({ de: busca.get("de") ?? undefined, ate: busca.get("ate") ?? undefined });
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  const aeronave = await aeronaveAtiva();
  const [lista, horimetro] = await Promise.all([listarAnotacoes(aeronave.id, 2000), ultimoHorimetro(aeronave.id)]);
  const abertas = lista.filter((a) => !a.resolvida_em);
  const resolvidas = lista.filter((a) => a.resolvida_em && noPeriodo(a.data, periodo));

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";

  const wa = wb.addWorksheet("PARA A PRÓXIMA REVISÃO");
  const colunas = [
    { header: "DATA", key: "data", width: 12, style: { numFmt: DATA_BR } },
    { header: "GRAVIDADE", key: "gravidade", width: 12 },
    { header: "HORÍMETRO", key: "horimetro", width: 11, style: { numFmt: DECIMAL_1 } },
    { header: "ANOTOU", key: "autor", width: 16 },
    { header: "O QUE FOI VISTO", key: "descricao", width: 60 },
  ];
  wa.columns = colunas;
  formatarCabecalho(wa, colunas.length);
  if (abertas.length === 0) wa.addRow({ descricao: "NENHUMA ANOTAÇÃO ABERTA" });
  for (const a of abertas) {
    wa.addRow({ data: dataExcel(a.data), gravidade: ROTULO_GRAVIDADE[a.gravidade].toUpperCase(), horimetro: a.horimetro, autor: a.autor?.split(" ")[0] ?? "", descricao: a.descricao });
  }

  if (resolvidas.length > 0) {
    const wr = wb.addWorksheet("RESOLVIDAS");
    const colunasR = [
      { header: "ANOTADA", key: "data", width: 12, style: { numFmt: DATA_BR } },
      { header: "GRAVIDADE", key: "gravidade", width: 12 },
      { header: "O QUE FOI VISTO", key: "descricao", width: 44 },
      { header: "RESOLVIDA EM", key: "resolvida", width: 12, style: { numFmt: DATA_BR } },
      { header: "COMO", key: "resolucao", width: 40 },
    ];
    wr.columns = colunasR;
    formatarCabecalho(wr, colunasR.length);
    for (const a of resolvidas) {
      wr.addRow({ data: dataExcel(a.data), gravidade: ROTULO_GRAVIDADE[a.gravidade].toUpperCase(), descricao: a.descricao, resolvida: dataExcel(a.resolvida_em!.slice(0, 10)), resolucao: a.resolucao ?? "" });
    }
  }

  const rotulo = rotuloPeriodo(periodo);
  const urgentes = abertas.filter((a) => a.gravidade === "URGENTE").length;
  const subtitulos = [
    `${abertas.length} ${abertas.length === 1 ? "anotação aberta" : "anotações abertas"}${urgentes ? ` (${urgentes} ${urgentes === 1 ? "urgente" : "urgentes"})` : ""} · horímetro atual ${fmtHorimetro(horimetro)}`,
    `Resolvidas: ${rotulo ? `anotadas ${rotulo}` : "todas"}`,
  ];
  return responderPlanilha(request, wb, nomeArquivo(`ANOTAÇÕES PP-ZNM${rotulo ? ` ${rotulo.replaceAll("/", "-")}` : ""}`), subtitulos, "ANOTAÇÕES DA AERONAVE · PP-ZNM");
}
