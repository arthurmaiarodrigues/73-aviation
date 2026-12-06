import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { aeronaveAtiva } from "@/lib/dados/cadastros";
import { ROTULO_GATILHO, ROTULO_STATUS, ROTULO_TIPO_CUSTO, listarDocumentos, listarManutencoes, listarPlano } from "@/lib/dados/manutencao";
import { DATA_BR, DECIMAL_1, MOEDA, adicionarTotal, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { horas as fmtHoras, horimetro as fmtHorimetro } from "@/lib/formato";
import { lerPeriodo, rotuloPeriodo, temPeriodo } from "@/lib/periodo";
import { veDados } from "@/lib/tipos";

export const runtime = "nodejs";

const SITUACAO_PLANO: Record<string, string> = { OK: "EM DIA", AVISO: "PERTO", VENCIDO: "VENCIDO", SEM_REGISTRO: "SEM REGISTRO" };
const SITUACAO_DOC: Record<string, string> = { OK: "EM DIA", AVISO: "VENCE EM BREVE", VENCIDO: "VENCIDO" };

/**
 * Manutenção em Excel ou PDF (06/12/2026, Arthur: "coloca o PDF também na
 * manutenção"). Plano (o que vence e quando), as idas à oficina do período,
 * os itens das notas e os documentos da aeronave. O piloto exporta também,
 * mas sem valores (mesma regra da tela).
 */
export async function GET(request: Request) {
  const busca = new URL(request.url).searchParams;
  const periodo = lerPeriodo({ de: busca.get("de") ?? undefined, ate: busca.get("ate") ?? undefined });
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });
  const valores = veDados(usuario.perfil);

  const aeronave = await aeronaveAtiva();
  const [plano, todas, documentos] = await Promise.all([listarPlano(aeronave.id), listarManutencoes(aeronave.id), listarDocumentos(aeronave.id)]);
  // A ida à oficina que toca o intervalo (igual à tela).
  const manutencoes = todas
    .filter((m) => !temPeriodo(periodo) || ((!periodo.ate || m.data_inicio <= periodo.ate) && (!periodo.de || (m.data_fim ?? m.data_inicio) >= periodo.de)))
    .sort((a, b) => a.data_inicio.localeCompare(b.data_inicio));

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";

  // 1. Plano: o mais urgente primeiro.
  const peso: Record<string, number> = { VENCIDO: 0, AVISO: 1, SEM_REGISTRO: 3, OK: 2 };
  const wp = wb.addWorksheet("PLANO");
  const colunasPlano = [
    { header: "ITEM", key: "item", width: 34 },
    { header: "GATILHO", key: "gatilho", width: 16 },
    { header: "INTERVALO", key: "intervalo", width: 18 },
    { header: "ÚLTIMA", key: "ultima", width: 12, style: { numFmt: DATA_BR } },
    { header: "CÉLULA NA ÚLTIMA", key: "ultima_celula", width: 12, style: { numFmt: DECIMAL_1 } },
    { header: "PRÓXIMA (CÉLULA)", key: "proxima_celula", width: 12, style: { numFmt: DECIMAL_1 } },
    { header: "FALTAM (H)", key: "faltam_h", width: 10, style: { numFmt: DECIMAL_1 } },
    { header: "PRÓXIMA (DATA)", key: "proxima_data", width: 12, style: { numFmt: DATA_BR } },
    { header: "FALTAM (DIAS)", key: "faltam_d", width: 10 },
    { header: "SITUAÇÃO", key: "situacao", width: 14 },
  ];
  wp.columns = colunasPlano;
  formatarCabecalho(wp, colunasPlano.length);
  for (const p of [...plano].sort((a, b) => (peso[a.situacao] ?? 9) - (peso[b.situacao] ?? 9) || (a.horas_restantes ?? 1e9) - (b.horas_restantes ?? 1e9))) {
    wp.addRow({
      item: p.descricao,
      gatilho: ROTULO_GATILHO[p.gatilho].toUpperCase(),
      intervalo: [p.intervalo_horas ? `${fmtHoras(p.intervalo_horas)}` : null, p.intervalo_meses ? `${p.intervalo_meses} meses` : null].filter(Boolean).join(" / "),
      ultima: dataExcel(p.ultima_data),
      ultima_celula: p.ultima_celula,
      proxima_celula: p.proxima_celula,
      faltam_h: p.horas_restantes,
      proxima_data: dataExcel(p.proxima_data),
      faltam_d: p.dias_restantes,
      situacao: SITUACAO_PLANO[p.situacao] ?? p.situacao,
    });
  }

  // 2. Idas à oficina no período.
  const wm = wb.addWorksheet("MANUTENÇÕES");
  const colunasMan = [
    { header: "ENTRADA", key: "entrada", width: 12, style: { numFmt: DATA_BR } },
    { header: "SAÍDA", key: "saida", width: 12, style: { numFmt: DATA_BR } },
    { header: "DESCRIÇÃO", key: "descricao", width: 38 },
    { header: "OFICINA", key: "oficina", width: 24 },
    { header: "HORÍMETRO", key: "horimetro", width: 11, style: { numFmt: DECIMAL_1 } },
    ...(valores ? [{ header: "PAGOU", key: "pagador", width: 14 }, { header: "TOTAL", key: "total", width: 14, style: { numFmt: MOEDA } }] : []),
    { header: "SITUAÇÃO", key: "situacao", width: 14 },
  ];
  wm.columns = colunasMan;
  formatarCabecalho(wm, colunasMan.length);
  if (manutencoes.length === 0) wm.addRow({ descricao: temPeriodo(periodo) ? "NENHUMA MANUTENÇÃO NO PERÍODO" : "NENHUMA MANUTENÇÃO REGISTRADA" });
  for (const m of manutencoes) {
    wm.addRow({
      entrada: dataExcel(m.data_inicio),
      saida: dataExcel(m.data_fim),
      descricao: m.descricao,
      oficina: m.fornecedor ?? "",
      horimetro: m.horimetro,
      pagador: m.pagador,
      total: m.total,
      situacao: ROTULO_STATUS[m.status].toUpperCase(),
    });
  }
  if (valores && manutencoes.length > 0) adicionarTotal(wm, ["TOTAL", null, null, null, null, null, Math.round(manutencoes.reduce((s, m) => s + (m.total ?? 0), 0) * 100) / 100]);

  // 3. Itens das notas (só quem vê valores).
  const itens = manutencoes.flatMap((m) => m.itens.map((i) => ({ m, i })));
  if (valores && itens.length > 0) {
    const wi = wb.addWorksheet("ITENS DAS NOTAS");
    const colunasItens = [
      { header: "ENTRADA", key: "entrada", width: 12, style: { numFmt: DATA_BR } },
      { header: "MANUTENÇÃO", key: "manutencao", width: 28 },
      { header: "ITEM DA NOTA", key: "item", width: 38 },
      { header: "ITEM DO PLANO", key: "plano", width: 24 },
      { header: "DIVIDE", key: "divide", width: 18 },
      { header: "VALOR", key: "valor", width: 14, style: { numFmt: MOEDA } },
    ];
    wi.columns = colunasItens;
    formatarCabecalho(wi, colunasItens.length);
    for (const { m, i } of itens) {
      wi.addRow({
        entrada: dataExcel(m.data_inicio),
        manutencao: m.descricao,
        item: i.descricao,
        plano: i.plano_item ?? "",
        divide: i.pago_pelo_fundo ? "FUNDO DE RESERVA" : ROTULO_TIPO_CUSTO[i.tipo_custo].toUpperCase(),
        valor: i.valor,
      });
    }
    adicionarTotal(wi, ["TOTAL", null, null, null, null, Math.round(itens.reduce((s, x) => s + x.i.valor, 0) * 100) / 100]);
  }

  // 4. Documentos da aeronave.
  const wd = wb.addWorksheet("DOCUMENTOS");
  const colunasDoc = [
    { header: "DOCUMENTO", key: "tipo", width: 26 },
    { header: "NÚMERO", key: "numero", width: 18 },
    { header: "EMISSÃO", key: "emissao", width: 12, style: { numFmt: DATA_BR } },
    { header: "VENCIMENTO", key: "vencimento", width: 12, style: { numFmt: DATA_BR } },
    { header: "DIAS", key: "dias", width: 8 },
    { header: "SITUAÇÃO", key: "situacao", width: 16 },
  ];
  wd.columns = colunasDoc;
  formatarCabecalho(wd, colunasDoc.length);
  if (documentos.length === 0) wd.addRow({ tipo: "NENHUM DOCUMENTO CADASTRADO" });
  for (const d of documentos) {
    wd.addRow({ tipo: d.tipo, numero: d.numero ?? "", emissao: dataExcel(d.emissao), vencimento: dataExcel(d.vencimento), dias: d.dias_restantes, situacao: SITUACAO_DOC[d.situacao] ?? d.situacao });
  }

  const rotulo = rotuloPeriodo(periodo);
  const atual = plano[0];
  const vencidos = plano.filter((p) => p.situacao === "VENCIDO").length;
  const subtitulos = [
    `${aeronave.matricula} · ${fmtHoras(atual?.celula_atual ?? null)} de célula (horímetro ${fmtHorimetro(atual?.horimetro_atual ?? null)})${vencidos ? ` · ${vencidos} ${vencidos === 1 ? "item vencido" : "itens vencidos"} no plano` : ""}`,
    `Manutenções: ${rotulo ?? "todas"} · o plano e os documentos mostram a situação de hoje`,
  ];
  return responderPlanilha(request, wb, nomeArquivo(`MANUTENÇÃO PP-ZNM${rotulo ? ` ${rotulo.replaceAll("/", "-")}` : ""}`), subtitulos, "MANUTENÇÃO · PP-ZNM");
}
