import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { aeronaveAtiva, listarCategorias, listarSocios } from "@/lib/dados/cadastros";
import { listarDespesas } from "@/lib/dados/financeiro";
import { DATA_BR, MOEDA, adicionarTotal, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { lerPeriodo, rotuloPeriodo } from "@/lib/periodo";
import { emLista, marcadosDaUrl } from "@/lib/marcados";
import { ROTULO_CRITERIO, veDados } from "@/lib/tipos";

export const runtime = "nodejs";

/** Uma coluna por sócio com a parte de cada um — o formato que os sócios já conhecem. */
export async function GET(request: Request) {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veDados(usuario.perfil)) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  const url = new URL(request.url);
  const p = (k: string) => url.searchParams.get(k) || undefined;
  const marcados = marcadosDaUrl(url.searchParams.getAll("socio"));
  const aeronave = await aeronaveAtiva();
  const [despesas, socios, categorias] = await Promise.all([
    listarDespesas(aeronave.id, { q: p("q"), de: p("de"), ate: p("ate"), categoria: p("categoria"), socios: marcados, criterio: p("criterio"), status: p("status") }, 5000),
    listarSocios(),
    listarCategorias(),
  ]);

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";
  const ws = wb.addWorksheet("DESPESAS");

  const colunas = [
    { header: "DATA", key: "data", width: 12, style: { numFmt: DATA_BR } },
    { header: "DESCRIÇÃO", key: "descricao", width: 40 },
    { header: "CATEGORIA", key: "categoria", width: 26 },
    { header: "FORNECEDOR", key: "fornecedor", width: 24 },
    { header: "PAGOU", key: "pagador", width: 14 },
    { header: "RATEIO", key: "criterio", width: 20 },
    { header: "VALOR", key: "valor", width: 14, style: { numFmt: MOEDA } },
    { header: "DESCONTO", key: "desconto", width: 12, style: { numFmt: MOEDA } },
    ...socios.map((s) => ({ header: s.apelido, key: `s_${s.id}`, width: 14, style: { numFmt: MOEDA } })),
    { header: "SITUAÇÃO", key: "status", width: 12 },
    { header: "COMPROVANTE DE PAGAMENTO", key: "pagamento", width: 14 },
    { header: "OBSERVAÇÃO", key: "obs", width: 30 },
  ];
  ws.columns = colunas;
  formatarCabecalho(ws, colunas.length);

  for (const d of [...despesas].reverse()) {
    const linha: Record<string, unknown> = {
      data: dataExcel(d.data),
      descricao: d.descricao,
      categoria: d.categoria,
      fornecedor: d.fornecedor ?? "",
      pagador: d.pagador,
      criterio: ROTULO_CRITERIO[d.criterio].toUpperCase() + (d.socio_direto ? ` → ${d.socio_direto}` : ""),
      valor: d.valor,
      desconto: d.desconto > 0 ? d.desconto : null,
      status: d.status,
      pagamento: d.pagamento_path ? "SIM" : "",
      obs: d.observacao ?? "",
    };
    for (const r of d.rateios) linha[`s_${r.socio_id}`] = r.valor;
    ws.addRow(linha);
  }

  const totais: (string | number | null)[] = ["TOTAL", null, null, null, null, null, despesas.reduce((s, d) => s + d.valor, 0), despesas.reduce((s, d) => s + d.desconto, 0)];
  for (const s of socios) totais.push(despesas.reduce((acc, d) => acc + (d.rateios.find((r) => r.socio_id === s.id)?.valor ?? 0), 0));
  adicionarTotal(ws, totais);

  // O PDF leva escrito no cabeçalho o recorte que a tela tinha.
  const periodo = lerPeriodo({ de: p("de"), ate: p("ate") });
  const categoria = p("categoria") ? categorias.find((c) => String(c.id) === p("categoria"))?.nome : null;
  const socio = emLista([...socios.filter((s) => marcados.includes(s.id)).map((s) => s.apelido), ...(marcados.includes("CAIXA") ? ["CAIXA"] : [])]);
  const criterio = p("criterio") ? ROTULO_CRITERIO[p("criterio") as keyof typeof ROTULO_CRITERIO] : null;
  const subtitulos = [
    `Período: ${rotuloPeriodo(periodo) ?? "todos os lançamentos"}`,
    [
      p("q") ? `busca "${p("q")}"` : null,
      categoria ? `categoria ${categoria}` : null,
      socio ? `pagou / direto a ${socio}` : null,
      criterio ? `rateio ${criterio.toLowerCase()}` : null,
      p("status") ? `situação ${p("status")!.toLowerCase()}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  ].filter(Boolean);
  const nome = nomeArquivo(`DESPESAS PP-ZNM${rotuloPeriodo(periodo) ? ` ${rotuloPeriodo(periodo)!.replaceAll("/", "-")}` : ""}`);
  return responderPlanilha(request, wb, nome, subtitulos, "DESPESAS PP-ZNM");
}
