import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { aeronaveAtiva } from "@/lib/dados/cadastros";
import { saldoDoFundo } from "@/lib/dados/financeiro";
import { historicoDoValor, movimentosDoFundo } from "@/lib/dados/fundo";
import { MOEDA, adicionarTotal, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { hoje, inicioDoMes, mesPorExtenso, reais } from "@/lib/formato";
import { veDados } from "@/lib/tipos";

export const runtime = "nodejs";

/**
 * Fundo de reserva em Excel ou PDF (06/12/2026, "coloca o PDF em todos"):
 * provisões por mês com a coluna de cada sócio, as saídas e o histórico do
 * valor por hora.
 */
export async function GET(request: Request) {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veDados(usuario.perfil)) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  const aeronave = await aeronaveAtiva();
  const [saldo, movimentos, historico] = await Promise.all([saldoDoFundo(aeronave.id), movimentosDoFundo(aeronave.id, 5000), historicoDoValor(aeronave.id)]);
  const mesAtual = inicioDoMes(hoje());
  const vigente = historico.find((h) => h.vigente_desde <= mesAtual) ?? null;
  const valorAtual = vigente?.valor_por_hora ?? aeronave.fundo_reserva_por_hora;
  const meses = [...new Set(movimentos.map((m) => m.mes))].sort();
  const socios = [...new Set(movimentos.filter((m) => m.socio).map((m) => m.socio!))].sort();
  const redondo = (v: number) => Math.round(v * 100) / 100;

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";

  const ws = wb.addWorksheet("PROVISÕES POR MÊS");
  const colunas = [
    { header: "MÊS", key: "mes", width: 18 },
    { header: "R$/H", key: "vh", width: 10, style: { numFmt: MOEDA } },
    ...socios.map((s) => ({ header: s, key: `s_${s}`, width: 14, style: { numFmt: MOEDA } })),
    { header: "ENTRADA", key: "entrada", width: 14, style: { numFmt: MOEDA } },
    { header: "SAÍDA", key: "saida", width: 14, style: { numFmt: MOEDA } },
    { header: "SAÍDA: O QUÊ", key: "oque", width: 34 },
  ];
  ws.columns = colunas;
  formatarCabecalho(ws, colunas.length);
  if (meses.length === 0) ws.addRow({ mes: "NENHUMA PROVISÃO" });
  for (const mes of meses) {
    const entrada = movimentos.filter((m) => m.mes === mes && m.tipo === "ENTRADA");
    const saida = movimentos.filter((m) => m.mes === mes && m.tipo === "SAIDA");
    const linha: Record<string, unknown> = {
      mes: mesPorExtenso(mes).toUpperCase(),
      vh: entrada[0]?.valor_por_hora ?? null,
      entrada: redondo(entrada.reduce((s, m) => s + m.valor, 0)),
      saida: saida.length ? redondo(saida.reduce((s, m) => s + m.valor, 0)) : null,
      oque: saida.map((m) => m.descricao ?? "").filter(Boolean).join(" · "),
    };
    for (const s of socios) {
      const e = entrada.find((m) => m.socio === s);
      if (e) linha[`s_${s}`] = e.valor;
    }
    ws.addRow(linha);
  }
  const entradas = movimentos.filter((m) => m.tipo === "ENTRADA");
  const saidas = movimentos.filter((m) => m.tipo === "SAIDA");
  if (meses.length > 0) {
    adicionarTotal(ws, [
      "TOTAL",
      null,
      ...socios.map((s) => redondo(entradas.filter((m) => m.socio === s).reduce((t, m) => t + m.valor, 0))),
      redondo(entradas.reduce((t, m) => t + m.valor, 0)),
      redondo(saidas.reduce((t, m) => t + m.valor, 0)),
    ]);
  }

  if (historico.length > 0) {
    const wh = wb.addWorksheet("VALOR POR HORA");
    const colunasH = [
      { header: "A PARTIR DE", key: "desde", width: 20 },
      { header: "R$ POR HORA", key: "valor", width: 14, style: { numFmt: MOEDA } },
      { header: "", key: "vigente", width: 12 },
    ];
    wh.columns = colunasH;
    formatarCabecalho(wh, colunasH.length);
    for (const h of [...historico].reverse()) wh.addRow({ desde: mesPorExtenso(h.vigente_desde).toUpperCase(), valor: h.valor_por_hora, vigente: h.id === vigente?.id ? "VIGENTE" : "" });
  }

  const subtitulos = [
    `Saldo do fundo: ${reais(saldo)} · ${reais(entradas.reduce((t, m) => t + m.valor, 0))} provisionados · ${reais(saidas.reduce((t, m) => t + m.valor, 0))} usados`,
    `Valor por hora: ${valorAtual > 0 ? `${reais(valorAtual)}${vigente ? ` desde ${mesPorExtenso(vigente.vigente_desde)}` : ""}` : "a definir (nada é cobrado enquanto os sócios não decidirem)"}`,
  ];
  return responderPlanilha(request, wb, nomeArquivo("FUNDO DE RESERVA PP-ZNM"), subtitulos, "FUNDO DE RESERVA · PP-ZNM");
}
