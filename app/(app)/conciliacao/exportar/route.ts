import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { aeronaveAtiva } from "@/lib/dados/cadastros";
import { listarExtrato, resumoConciliacao } from "@/lib/dados/conciliacao";
import { saldoDoCaixa } from "@/lib/dados/financeiro";
import { DATA_BR, MOEDA, adicionarTotal, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { mesPorExtenso, reais } from "@/lib/formato";
import { veDados } from "@/lib/tipos";

export const runtime = "nodejs";

const SITUACAO: Record<string, string> = { PENDENTE: "PENDENTE", CONCILIADO: "CONCILIADA", IGNORADO: "IGNORADA" };

/**
 * Conciliação em Excel ou PDF (06/12/2026, "coloca o PDF em todos"): as
 * linhas do extrato do banco com o que cada uma casou, no mesmo recorte da
 * tela (ver = pendentes|conciliadas|ignoradas|todas, mes = AAAA-MM), e o
 * resumo por mês.
 */
export async function GET(request: Request) {
  const busca = new URL(request.url).searchParams;
  const verParam = busca.get("ver") ?? "pendentes";
  const mes = /^\d{4}-\d{2}$/.test(busca.get("mes") ?? "") ? busca.get("mes")! : undefined;
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veDados(usuario.perfil)) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  const ver = verParam === "todas" ? undefined : verParam === "conciliadas" ? "CONCILIADO" : verParam === "ignoradas" ? "IGNORADO" : "PENDENTE";
  const aeronave = await aeronaveAtiva();
  const [linhas, resumo, caixa] = await Promise.all([listarExtrato(aeronave.id, { status: ver, mes }), resumoConciliacao(aeronave.id), saldoDoCaixa()]);
  const ordenadas = [...linhas].sort((a, b) => a.data.localeCompare(b.data));

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";
  const ws = wb.addWorksheet("EXTRATO DO BANCO");
  const colunas = [
    { header: "DATA", key: "data", width: 12, style: { numFmt: DATA_BR } },
    { header: "BANCO", key: "banco", width: 14 },
    { header: "HISTÓRICO", key: "descricao", width: 40 },
    { header: "VALOR", key: "valor", width: 14, style: { numFmt: MOEDA } },
    { header: "SITUAÇÃO", key: "situacao", width: 12 },
    { header: "CASOU COM / MOTIVO", key: "casado", width: 40 },
  ];
  ws.columns = colunas;
  formatarCabecalho(ws, colunas.length);
  if (ordenadas.length === 0) ws.addRow({ descricao: "NENHUMA LINHA NESSE RECORTE" });
  for (const l of ordenadas) {
    ws.addRow({
      data: dataExcel(l.data),
      banco: l.banco,
      descricao: l.descricao ?? l.referencia ?? "",
      valor: l.valor,
      situacao: SITUACAO[l.status] ?? l.status,
      casado: l.status === "IGNORADO" ? (l.motivo_ignorar ?? "") : (l.casado ?? ""),
    });
  }
  if (ordenadas.length > 0) adicionarTotal(ws, ["TOTAL", null, null, Math.round(ordenadas.reduce((s, l) => s + l.valor, 0) * 100) / 100]);

  if (resumo.length > 0) {
    const wr = wb.addWorksheet("RESUMO POR MÊS");
    const colunasR = [
      { header: "MÊS", key: "mes", width: 18 },
      { header: "LINHAS", key: "linhas", width: 8 },
      { header: "CONCILIADAS", key: "conciliadas", width: 12 },
      { header: "IGNORADAS", key: "ignoradas", width: 11 },
      { header: "PENDENTES", key: "pendentes", width: 11 },
      { header: "ENTRADAS", key: "entradas", width: 14, style: { numFmt: MOEDA } },
      { header: "SAÍDAS", key: "saidas", width: 14, style: { numFmt: MOEDA } },
    ];
    wr.columns = colunasR;
    formatarCabecalho(wr, colunasR.length);
    for (const r of [...resumo].sort((a, b) => a.mes.localeCompare(b.mes))) wr.addRow({ ...r, mes: mesPorExtenso(r.mes).toUpperCase() });
  }

  const rotuloVer = verParam === "todas" ? "todas as linhas" : verParam === "conciliadas" ? "só as conciliadas" : verParam === "ignoradas" ? "só as ignoradas" : "só as pendentes";
  const saldoExtrato = resumo.reduce((s, r) => s + r.entradas - r.saidas, 0);
  const subtitulos = [`${mes ? `Mês: ${mesPorExtenso(`${mes}-01`)}` : "Todos os meses"} · ${rotuloVer}`, `Saldo pelo extrato: ${reais(saldoExtrato)} · caixa no app: ${reais(caixa.saldo)}`];
  return responderPlanilha(request, wb, nomeArquivo(`CONCILIAÇÃO PP-ZNM${mes ? ` ${mes}` : ""}`), subtitulos, "CONCILIAÇÃO BANCÁRIA · PP-ZNM");
}
