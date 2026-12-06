import "server-only";

import { NextResponse } from "next/server";
import type ExcelJS from "exceljs";

import { cabecalhosXlsx } from "@/lib/dados/exportacao";
import { planilhaEmPdf, PlanilhaGrandeDemais } from "@/lib/pdf/planilha";
import { cabecalhosPdf } from "@/lib/pdf/tabela";

/**
 * A RESPOSTA DE UMA EXPORTAÇÃO: EXCEL, OU O MESMO CONTEÚDO EM PDF.
 * Mesmo padrão do app da AMR Obras (lib/dados/responder-planilha.ts de lá).
 *
 * A rota monta a planilha como sempre e termina aqui. Sem nada no endereço,
 * sai o Excel; com `?formato=pdf`, sai a mesma planilha desenhada em PDF
 * (lib/pdf/planilha.ts) — o que muda de um formato para o outro é só o papel.
 *
 * `nome` é o nome do arquivo Excel, com `.xlsx`; o PDF leva o mesmo nome com a
 * outra extensão, e o título do papel sai dele, sem a data da frente.
 */
export async function responderPlanilha(request: Request, wb: ExcelJS.Workbook, nome: string, subtitulos: string[] = [], tituloDoPapel?: string): Promise<NextResponse> {
  const pedido = new URL(request.url).searchParams;
  if (pedido.get("formato") !== "pdf") {
    const buffer = await wb.xlsx.writeBuffer();
    return new NextResponse(buffer as ArrayBuffer, { headers: cabecalhosXlsx(nome) });
  }

  const semExtensao = nome.replace(/\.xlsx$/i, "");
  // `tituloDoPapel`: quando o nome do arquivo leva o período ("… de 01-10-2026 a 31-10-2026"), o papel usa o título limpo e o período vai nos subtítulos.
  const titulo = tituloDoPapel ?? semExtensao.replace(/^\d{4}-\d{2}-\d{2} - /, "").replace(/_/g, " ");
  const agora = new Date().toLocaleString("pt-BR", { timeZone: "America/Bahia", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  try {
    const bytes = await planilhaEmPdf(wb, titulo, `73 Aviation · PP-ZNM · gerado em ${agora}`, { grande: pedido.get("grande") === "1", subtitulos });
    return new NextResponse(bytes as unknown as BodyInit, { headers: cabecalhosPdf(`${semExtensao}.pdf`) });
  } catch (e) {
    if (e instanceof PlanilhaGrandeDemais) {
      return new NextResponse(e.message, {
        status: 413,
        headers: { "content-type": "text/plain; charset=utf-8", "x-paginas": String(e.paginas), "x-pode-insistir": e.podeInsistir ? "1" : "0" },
      });
    }
    throw e;
  }
}
