import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { aeronaveAtiva, listarCategorias, listarSocios } from "@/lib/dados/cadastros";
import { devidoPorSocio, listarReembolsos, rotuloPorConta } from "@/lib/dados/reembolsos";
import { DATA_BR, MOEDA, adicionarTotal, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { marcadosDaUrl } from "@/lib/marcados";
import { lerPeriodo, rotuloPeriodo } from "@/lib/periodo";

export const runtime = "nodejs";

/**
 * Reembolsos ao piloto em Excel ou PDF (06/12/2026, "coloca o PDF em todos").
 * Mesmos filtros da tela; uma coluna por sócio com a parte dele e a situação
 * de cada lançamento (quem ainda falta pagar). O piloto exporta os dele (RLS).
 */
export async function GET(request: Request) {
  const busca = new URL(request.url).searchParams;
  const p = (k: string) => busca.get(k) || undefined;
  const periodo = lerPeriodo({ de: p("de"), ate: p("ate") });
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  const aeronave = await aeronaveAtiva();
  const recorte = usuario.perfil === "socio" && usuario.socioId ? { socioId: usuario.socioId, confirmados: true } : {};
  const marcados = marcadosDaUrl(busca.getAll("socio"));
  const filtro = { q: p("q"), de: periodo.de ?? undefined, ate: periodo.ate ?? undefined, socios: marcados, situacao: p("situacao"), categoria: p("categoria") };
  const [lista, socios, categorias] = await Promise.all([listarReembolsos(aeronave.id, { ...recorte, ...filtro }, 3000), listarSocios({ somenteAtivos: true }), listarCategorias()]);
  const reembolsos = lista.filter((r) => r.status !== "PENDENTE").sort((a, b) => a.data.localeCompare(b.data));
  const apelido = (id: string) => socios.find((s) => s.id === id)?.apelido ?? "?";
  const redondo = (v: number) => Math.round(v * 100) / 100;

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";
  const ws = wb.addWorksheet("REEMBOLSOS");
  const colunas = [
    { header: "DATA", key: "data", width: 12, style: { numFmt: DATA_BR } },
    { header: "PILOTO", key: "piloto", width: 14 },
    { header: "O QUÊ", key: "descricao", width: 30 },
    { header: "CIDADE", key: "cidade", width: 16 },
    { header: "DIVISÃO", key: "divisao", width: 18 },
    { header: "VALOR", key: "valor", width: 13, style: { numFmt: MOEDA } },
    ...socios.map((s) => ({ header: s.apelido, key: `s_${s.id}`, width: 13, style: { numFmt: MOEDA } })),
    { header: "SITUAÇÃO", key: "situacao", width: 26 },
  ];
  ws.columns = colunas;
  formatarCabecalho(ws, colunas.length);
  if (reembolsos.length === 0) ws.addRow({ descricao: "NENHUM REEMBOLSO COM ESSES FILTROS" });
  for (const r of reembolsos) {
    const faltam = r.partes.filter((x) => !r.pagos.includes(x.socio_id)).map((x) => apelido(x.socio_id));
    const linha: Record<string, unknown> = {
      data: dataExcel(r.data),
      piloto: r.piloto.split(" ")[0],
      descricao: r.descricao.replace(/^REEMBOLSO PILOTO: /, ""),
      cidade: r.cidade ?? "",
      divisao: r.peloVoo ? "QUEM ESTAVA NO VOO" : r.criterio === "DIRETO" ? `SÓ ${r.socio}` : r.criterio === "POR_HORAS" ? "PELAS HORAS" : "PARTES IGUAIS",
      valor: r.valor,
      situacao: faltam.length === 0 ? "PAGO" : r.pagos.length === 0 ? "A PAGAR" : `FALTA ${faltam.join(", ")}`,
    };
    for (const x of r.partes) linha[`s_${x.socio_id}`] = x.valor;
    ws.addRow(linha);
  }
  if (reembolsos.length > 0) {
    adicionarTotal(ws, [
      "TOTAL",
      null,
      null,
      null,
      null,
      redondo(reembolsos.reduce((t, r) => t + r.valor, 0)),
      ...socios.map((s) => redondo(reembolsos.reduce((t, r) => t + (r.partes.find((x) => x.socio_id === s.id)?.valor ?? 0), 0))),
    ]);
  }

  // Quanto cada sócio ainda deve ao piloto, dentro do filtro.
  const devido = devidoPorSocio(reembolsos);
  const wd = wb.addWorksheet("QUEM AINDA DEVE");
  const colunasD = [
    { header: "SÓCIO", key: "socio", width: 16 },
    { header: "LANÇAMENTOS", key: "itens", width: 12 },
    { header: "A PAGAR", key: "valor", width: 14, style: { numFmt: MOEDA } },
  ];
  wd.columns = colunasD;
  formatarCabecalho(wd, colunasD.length);
  if (devido.length === 0) wd.addRow({ socio: "NADA PENDENTE" });
  for (const d of devido) wd.addRow({ socio: apelido(d.socio_id), itens: d.itens, valor: d.valor });
  if (devido.length > 0) adicionarTotal(wd, ["TOTAL", devido.reduce((t, d) => t + d.itens, 0), redondo(devido.reduce((t, d) => t + d.valor, 0))]);

  const rotulo = rotuloPeriodo(periodo);
  const pilotos = [...new Set(reembolsos.map((r) => r.piloto))];
  const pix = reembolsos.find((r) => r.pix)?.pix ?? null;
  const filtros = [
    p("q") ? `busca "${p("q")}"` : null,
    rotuloPorConta(marcados, socios),
    p("situacao") === "A_PAGAR" ? "a pagar" : p("situacao") === "PAGO" ? "pagos" : null,
    p("categoria") ? `categoria ${categorias.find((c) => String(c.id) === p("categoria"))?.nome ?? "?"}` : null,
  ].filter(Boolean);
  const subtitulos = [
    `Período: ${rotulo ?? "todos os lançamentos"}${filtros.length ? ` · ${filtros.join(" · ")}` : ""}`,
    `${pilotos.join(" · ") || "—"}${pix ? ` · PIX ${pix}` : ""}`,
  ];
  return responderPlanilha(request, wb, nomeArquivo(`REEMBOLSOS AO PILOTO${rotulo ? ` ${rotulo.replaceAll("/", "-")}` : ""}`), subtitulos, "REEMBOLSOS AO PILOTO · PP-ZNM");
}
