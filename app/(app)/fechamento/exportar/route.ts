import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { aeronaveAtiva, listarSocios } from "@/lib/dados/cadastros";
import { acertoSugerido, linhasDoPeriodo, mesesEntre, resumoDoPeriodo, type ResumoSocio } from "@/lib/dados/fechamento";
import { DATA_BR, DECIMAL_1, MOEDA, adicionarTotal, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { horimetro as fmtHorimetro, mesPorExtenso } from "@/lib/formato";
import { veDados } from "@/lib/tipos";

export const runtime = "nodejs";

const MES = /^\d{4}-\d{2}$/;

/**
 * Fechamento em Excel ou PDF (06/12/2026, Arthur: "coloca o PDF também no
 * fechamento do mês"). O mesmo conteúdo da página de impressão: os
 * lançamentos com a coluna de cada sócio, o resumo por sócio e o acerto
 * sugerido. `mes` = AAAA-MM; `ate` = AAAA-MM para um período de vários meses.
 */
export async function GET(request: Request) {
  const busca = new URL(request.url).searchParams;
  const mesParam = busca.get("mes") ?? "";
  if (!MES.test(mesParam)) return new NextResponse("Escolha o mês do fechamento.", { status: 400 });
  const mes = `${mesParam}-01`;
  const ateParam = busca.get("ate") ?? "";
  const ate = MES.test(ateParam) && `${ateParam}-01` > mes ? `${ateParam}-01` : mes;
  const meses = mesesEntre(mes, ate);
  const periodo = meses.length > 1;

  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veDados(usuario.perfil)) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  const aeronave = await aeronaveAtiva();
  const [{ resumo, fechamentos }, linhas, socios] = await Promise.all([resumoDoPeriodo(aeronave.id, meses), linhasDoPeriodo(aeronave.id, meses), listarSocios()]);
  const fechamento = fechamentos[fechamentos.length - 1];
  const fechado = fechamentos.every((f) => f?.status === "FECHADO");
  const titulo = periodo ? `${mesPorExtenso(mes)} a ${mesPorExtenso(ate)}` : mesPorExtenso(mes);
  const acerto = acertoSugerido(resumo);
  const apelidos = socios.filter((s) => resumo.some((r) => r.socio_id === s.id)).map((s) => s.apelido);
  const totalHoras = linhas.filter((l) => l.tipo === "VOO").reduce((s, l) => s + (l.horas ?? 0), 0);
  const totalDespesas = linhas.filter((l) => l.tipo === "DESPESA").reduce((s, l) => s + (l.valor ?? 0), 0);
  const totalAportes = linhas.filter((l) => l.tipo === "APORTE").reduce((s, l) => s + (l.valor ?? 0), 0);

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";

  // 1. Lançamentos: uma linha por voo, despesa e aporte; nas colunas dos sócios, horas (voo) ou reais.
  const ws = wb.addWorksheet("LANÇAMENTOS");
  const colunas = [
    { header: "DATA", key: "data", width: 12, style: { numFmt: DATA_BR } },
    { header: "TIPO", key: "tipo", width: 9 },
    { header: "LANÇAMENTO", key: "descricao", width: 40 },
    { header: "TRECHO / CATEGORIA", key: "trecho", width: 24 },
    { header: "PAGOU", key: "pagador", width: 14 },
    { header: "HORAS", key: "horas", width: 8, style: { numFmt: DECIMAL_1 } },
    { header: "VALOR", key: "valor", width: 14, style: { numFmt: MOEDA } },
    ...apelidos.map((a) => ({ header: a, key: `s_${a}`, width: 14 })),
  ];
  ws.columns = colunas;
  formatarCabecalho(ws, colunas.length);
  for (const l of linhas) {
    const linha = ws.addRow({
      data: dataExcel(l.data),
      tipo: l.tipo,
      descricao: `${l.descricao}${l.criterio && l.criterio !== "IGUAL" ? ` · ${l.criterio.toLowerCase().replace("_", " ")}` : ""}`,
      trecho: l.trecho ?? "",
      pagador: l.pagador ?? "",
      horas: l.horas,
      valor: l.valor,
    });
    apelidos.forEach((a, i) => {
      const v = l.por_socio?.[a];
      if (v === undefined) return;
      const celula = linha.getCell(8 + i);
      celula.value = v;
      celula.numFmt = l.tipo === "VOO" ? DECIMAL_1 : MOEDA;
    });
  }
  const total = adicionarTotal(ws, ["TOTAL", null, null, null, null, Math.round(totalHoras * 10) / 10, Math.round(totalDespesas * 100) / 100, ...apelidos.map((a) => resumo.find((r) => r.apelido === a)?.rateado ?? 0)]);
  apelidos.forEach((_, i) => (total.getCell(8 + i).numFmt = MOEDA));

  // 2. Resumo por sócio: uma linha por item, uma coluna por sócio.
  const wr = wb.addWorksheet("RESUMO POR SÓCIO");
  const colunasResumo = [{ header: "ITEM", key: "item", width: 40 }, ...apelidos.map((a) => ({ header: a, key: `s_${a}`, width: 14 }))];
  wr.columns = colunasResumo;
  formatarCabecalho(wr, colunasResumo.length);
  const itens: [string, (s: ResumoSocio) => number, string][] = [
    ["HORAS VOADAS (USO COMUM JÁ DIVIDIDO)", (s) => s.horas, DECIMAL_1],
    ["% DE USO", (s) => (totalHoras > 0 ? s.horas / totalHoras : 0), "0.0%"],
    ["PARTE NOS RATEIOS", (s) => s.rateado, MOEDA],
    ["FUNDO DE RESERVA", (s) => s.fundo, MOEDA],
    ["COMBUSTÍVEL USADO (LITROS)", (s) => s.litros_consumidos, DECIMAL_1],
    ["COMBUSTÍVEL RETIRADO DO TANQUE (LITROS)", (s) => s.litros_abastecidos, DECIMAL_1],
    ["CRÉDITOS (APORTES, PAGOU DO BOLSO)", (s) => s.creditos, MOEDA],
    ["DÉBITOS (RATEIOS, FUNDO)", (s) => s.debitos, MOEDA],
    [periodo ? "SALDO DO PERÍODO" : "SALDO DO MÊS", (s) => s.saldo_mes, MOEDA],
  ];
  const valores = (f: (s: ResumoSocio) => number) => apelidos.map((a) => {
    const s = resumo.find((r) => r.apelido === a);
    return s ? f(s) : null;
  });
  for (const [rotulo, f, formato] of itens) {
    const linha = wr.addRow([rotulo, ...valores(f)]);
    apelidos.forEach((_, i) => (linha.getCell(2 + i).numFmt = formato));
  }
  const acumulado = adicionarTotal(wr, ["SALDO ACUMULADO COM A SOCIEDADE", ...valores((s) => s.saldo_acumulado)]);
  apelidos.forEach((_, i) => (acumulado.getCell(2 + i).numFmt = MOEDA));

  // 3. Acerto sugerido: quem transfere para quem.
  const wa = wb.addWorksheet("ACERTO SUGERIDO");
  const colunasAcerto = [
    { header: "QUEM PAGA", key: "de", width: 18 },
    { header: "PARA", key: "para", width: 18 },
    { header: "VALOR", key: "valor", width: 14, style: { numFmt: MOEDA } },
  ];
  wa.columns = colunasAcerto;
  formatarCabecalho(wa, colunasAcerto.length);
  if (acerto.transferencias.length === 0) wa.addRow({ de: "SALDOS ZERADOS", para: "", valor: null });
  for (const t of acerto.transferencias) wa.addRow({ de: t.de, para: t.para, valor: t.valor });
  if (acerto.transferencias.length > 0) adicionarTotal(wa, ["TOTAL", null, Math.round(acerto.transferencias.reduce((s, t) => s + t.valor, 0) * 100) / 100]);

  const situacao = fechado
    ? `${periodo ? "Período fechado" : "Mês fechado"}${fechamento?.fechado_em ? ` em ${new Date(fechamento.fechado_em).toLocaleDateString("pt-BR", { timeZone: "America/Bahia" })}` : ""}${fechamento?.fechado_por_nome ? ` por ${fechamento.fechado_por_nome}` : ""}${fechamento?.horimetro_final != null ? ` · horímetro no fim ${fmtHorimetro(fechamento.horimetro_final)}` : ""}`
    : `PRÉVIA — ${periodo ? "período" : "mês"} ainda aberto`;
  const subtitulos = [
    `Período: ${titulo}`,
    situacao,
    `${String(totalHoras.toFixed(1)).replace(".", ",")} h voadas · despesas ${totalDespesas.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} · aportes ${totalAportes.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`,
  ];
  const assunto = `FECHAMENTO ${titulo.toUpperCase().replaceAll("/", "-")}`;
  return responderPlanilha(request, wb, nomeArquivo(`${assunto} PP-ZNM`), subtitulos, `FECHAMENTO · ${titulo.toUpperCase()} · PP-ZNM`);
}
