import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { listarSocios } from "@/lib/dados/cadastros";
import { listarAportes, saldoDoCaixa } from "@/lib/dados/financeiro";
import { DATA_BR, MOEDA, adicionarTotal, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { reais } from "@/lib/formato";
import { lerPeriodo, noPeriodo, rotuloPeriodo } from "@/lib/periodo";
import { emLista, marcadosDaUrl } from "@/lib/marcados";
import { veDados } from "@/lib/tipos";

export const runtime = "nodejs";

/** Aportes em Excel ou PDF (06/12/2026, "coloca o PDF em todos"): a lista do filtro e o total por sócio. */
export async function GET(request: Request) {
  const busca = new URL(request.url).searchParams;
  const periodo = lerPeriodo({ de: busca.get("de") ?? undefined, ate: busca.get("ate") ?? undefined });
  const marcados = marcadosDaUrl(busca.getAll("socio"));
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veDados(usuario.perfil)) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  const [socios, todos, caixa] = await Promise.all([listarSocios({ somenteAtivos: true }), listarAportes(), saldoDoCaixa()]);
  const aportes = todos.filter((a) => noPeriodo(a.data, periodo) && (marcados.length === 0 || marcados.includes(a.socio_id))).sort((a, b) => a.data.localeCompare(b.data));

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";
  const ws = wb.addWorksheet("APORTES");
  const colunas = [
    { header: "DATA", key: "data", width: 12, style: { numFmt: DATA_BR } },
    { header: "SÓCIO", key: "socio", width: 16 },
    { header: "DESCRIÇÃO", key: "descricao", width: 44 },
    { header: "VALOR", key: "valor", width: 14, style: { numFmt: MOEDA } },
  ];
  ws.columns = colunas;
  formatarCabecalho(ws, colunas.length);
  if (aportes.length === 0) ws.addRow({ socio: "NENHUM APORTE" });
  for (const a of aportes) ws.addRow({ data: dataExcel(a.data), socio: a.socio, descricao: a.descricao ?? "", valor: a.valor });
  const total = Math.round(aportes.reduce((t, a) => t + a.valor, 0) * 100) / 100;
  if (aportes.length > 0) adicionarTotal(ws, ["TOTAL", null, null, total]);

  if (marcados.length !== 1) {
    const wr = wb.addWorksheet("POR SÓCIO");
    const colunasR = [
      { header: "SÓCIO", key: "socio", width: 16 },
      { header: "APORTES", key: "qtd", width: 10 },
      { header: "TOTAL", key: "total", width: 14, style: { numFmt: MOEDA } },
    ];
    wr.columns = colunasR;
    formatarCabecalho(wr, colunasR.length);
    for (const s of socios.filter((x) => marcados.length === 0 || marcados.includes(x.id))) {
      const dele = aportes.filter((a) => a.socio_id === s.id);
      wr.addRow({ socio: s.apelido, qtd: dele.length, total: Math.round(dele.reduce((t, a) => t + a.valor, 0) * 100) / 100 });
    }
    adicionarTotal(wr, ["TOTAL", aportes.length, total]);
  }

  const rotulo = rotuloPeriodo(periodo);
  const socio = emLista(socios.filter((s) => marcados.includes(s.id)).map((s) => s.apelido));
  const subtitulos = [`Período: ${rotulo ?? "todos os aportes"}${socio ? ` · só ${socio}` : ""}`, `Caixa hoje: ${reais(caixa.saldo)} (${reais(caixa.entradas)} entrou · ${reais(caixa.saidas)} saiu)`];
  return responderPlanilha(request, wb, nomeArquivo(`APORTES PP-ZNM${socio ? ` ${socio}` : ""}${rotulo ? ` ${rotulo.replaceAll("/", "-")}` : ""}`), subtitulos, "APORTES · PP-ZNM");
}
