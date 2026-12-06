import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { listarSocios } from "@/lib/dados/cadastros";
import { buscarManutencao } from "@/lib/dados/manutencao";
import { despesasDaManutencao } from "@/lib/dados/financeiro";
import { ROTULO_TIPO_CUSTO } from "@/lib/manutencao-constantes";
import { MOEDA, adicionarTotal, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { data as fmtData, horas as fmtHoras } from "@/lib/formato";
import { veDados } from "@/lib/tipos";

export const runtime = "nodejs";

/**
 * A nota da oficina em Excel ou PDF (06/12/2026): o mesmo do "relatório para
 * os sócios" — cada item com a parte de cada sócio e as horas do ciclo usadas
 * nos itens por uso — como arquivo, sem passar pelo "Salvar em PDF".
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veDados(usuario.perfil)) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  const m = await buscarManutencao(id);
  if (!m) return new NextResponse("Manutenção não encontrada.", { status: 404 });
  const [socios, despesas] = await Promise.all([listarSocios({ somenteAtivos: true }), despesasDaManutencao(id)]);

  const porDespesa = new Map(despesas.map((d) => [d.id, d]));
  const apelidos = socios.map((s) => s.apelido);
  const parte = (despesaId: string | null, apelido: string) => (despesaId ? (porDespesa.get(despesaId)?.rateios.find((r) => r.apelido === apelido)?.valor ?? 0) : 0);

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";
  const ws = wb.addWorksheet("NOTA DA OFICINA");
  const colunas = [
    { header: "ITEM DA NOTA", key: "item", width: 40 },
    { header: "ITEM DO PLANO", key: "plano", width: 24 },
    { header: "DIVIDE", key: "divide", width: 18 },
    { header: "VALOR", key: "valor", width: 14, style: { numFmt: MOEDA } },
    ...apelidos.map((a) => ({ header: a, key: `s_${a}`, width: 14, style: { numFmt: MOEDA } })),
  ];
  ws.columns = colunas;
  formatarCabecalho(ws, colunas.length);
  if (m.itens.length === 0) ws.addRow({ item: "NENHUM ITEM LANÇADO" });
  for (const i of m.itens) {
    const linha: Record<string, unknown> = {
      item: i.descricao,
      plano: i.plano_item ?? "",
      divide: i.pago_pelo_fundo ? "FUNDO DE RESERVA" : ROTULO_TIPO_CUSTO[i.tipo_custo].toUpperCase(),
      valor: i.valor,
    };
    for (const a of apelidos) linha[`s_${a}`] = parte(i.despesa_id, a);
    ws.addRow(linha);
  }
  const redondo = (v: number) => Math.round(v * 100) / 100;
  if (m.itens.length > 0) {
    adicionarTotal(ws, ["TOTAL DA NOTA", null, null, redondo(m.itens.reduce((s, i) => s + i.valor, 0)), ...apelidos.map((a) => redondo(m.itens.reduce((s, i) => s + parte(i.despesa_id, a), 0)))]);
  }

  // Horas do ciclo usadas nos itens por uso (todos usam o mesmo período).
  const porUso = m.itens.map((i) => porDespesa.get(i.despesa_id ?? "")).find((d) => d?.criterio === "POR_HORAS") ?? null;
  const ciclo = porUso
    ? `Itens por uso: horas de ${porUso.periodo_inicio ? fmtData(porUso.periodo_inicio) : "—"} a ${porUso.periodo_fim ? fmtData(porUso.periodo_fim) : "—"} — ${porUso.rateios
        .map((r) => `${r.apelido} ${fmtHoras(r.horas_base ?? 0)} (${r.percentual.toFixed(1).replace(".", ",")} %)`)
        .join(" · ")}`
    : null;
  const subtitulos = [
    `${fmtData(m.data_inicio)}${m.data_fim ? ` a ${fmtData(m.data_fim)}` : ""} · ${m.fornecedor ?? "oficina não informada"} · pago por ${m.pagador}`,
    ...(ciclo ? [ciclo] : []),
    m.pagador === "CAIXA" ? "A nota foi paga pelo caixa da sociedade." : `A nota foi paga por ${m.pagador}: o valor inteiro é crédito no extrato dele e a parte de cada um, débito.`,
  ];
  return responderPlanilha(request, wb, nomeArquivo(`NOTA DA OFICINA ${m.data_inicio} ${m.descricao}`.replaceAll("/", "-")), subtitulos, `NOTA DA OFICINA · ${m.descricao}`);
}
