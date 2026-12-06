import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { criarClienteServidor } from "@/lib/supabase/server";
import { aeronaveAtiva, listarFornecedores, listarSocios } from "@/lib/dados/cadastros";
import { DATA_BR, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { ROTULO_PERFIL, veDados, type Perfil } from "@/lib/tipos";

export const runtime = "nodejs";

/**
 * Cadastros em Excel ou PDF (06/12/2026, "coloca o PDF em todos"): aeronave,
 * sócios, pilotos, fornecedores e — só para o admin — os usuários. Os
 * aeródromos ficam fora (é a lista inteira da ANAC, milhares de linhas).
 * Telefone e PIX só para quem vê valores.
 */
export async function GET(request: Request) {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });
  const admin = usuario.perfil === "admin";
  const contatos = veDados(usuario.perfil);

  const supabase = await criarClienteServidor();
  const [aeronave, socios, fornecedores, { data: pilotos }, { data: usuarios }] = await Promise.all([
    aeronaveAtiva(),
    listarSocios(),
    listarFornecedores(),
    supabase.from("pilotos").select("nome, licenca, validade_licenca, pix, whatsapp, ativo").order("nome"),
    admin ? supabase.from("usuarios").select("nome, perfil, ativo, avisa_whatsapp").order("nome") : Promise.resolve({ data: [] as { nome: string; perfil: Perfil; ativo: boolean; avisa_whatsapp: boolean }[] }),
  ]);

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";

  const wa = wb.addWorksheet("AERONAVE");
  wa.columns = [
    { header: "CAMPO", key: "campo", width: 28 },
    { header: "VALOR", key: "valor", width: 24 },
  ];
  formatarCabecalho(wa, 2);
  for (const [campo, valor] of [
    ["MATRÍCULA", aeronave.matricula],
    ["MODELO", aeronave.modelo],
    ["BASE (ICAO)", aeronave.base_icao ?? ""],
    ["TANQUE (L)", aeronave.capacidade_combustivel_l ?? ""],
    ["CONSUMO MÉDIO (L/H)", aeronave.consumo_medio_lh ?? ""],
    ["TBO DO MOTOR (H)", aeronave.tbo_motor_horas ?? ""],
  ] as [string, string | number][]) {
    wa.addRow({ campo, valor: typeof valor === "number" ? String(valor).replace(".", ",") : valor });
  }

  const ws = wb.addWorksheet("SÓCIOS");
  const colunasS = [
    { header: "APELIDO", key: "apelido", width: 14 },
    { header: "NOME", key: "nome", width: 34 },
    { header: "COTA", key: "cota", width: 8 },
    { header: "DESDE", key: "desde", width: 12, style: { numFmt: DATA_BR } },
    { header: "ATÉ", key: "ate", width: 12, style: { numFmt: DATA_BR } },
    ...(contatos ? [{ header: "WHATSAPP", key: "whatsapp", width: 16 }] : []),
  ];
  ws.columns = colunasS;
  formatarCabecalho(ws, colunasS.length);
  for (const s of socios) {
    ws.addRow({ apelido: s.apelido, nome: s.nome, cota: `${String(s.cota).replace(".", ",")}%`, desde: dataExcel(s.ativo_desde), ate: dataExcel(s.ativo_ate), whatsapp: s.whatsapp ?? "" });
  }

  const wp = wb.addWorksheet("PILOTOS");
  const colunasP = [
    { header: "NOME", key: "nome", width: 30 },
    { header: "LICENÇA", key: "licenca", width: 16 },
    { header: "VALIDADE", key: "validade", width: 12, style: { numFmt: DATA_BR } },
    { header: "SITUAÇÃO", key: "situacao", width: 10 },
    ...(contatos ? [{ header: "WHATSAPP", key: "whatsapp", width: 16 }, { header: "PIX", key: "pix", width: 28 }] : []),
  ];
  wp.columns = colunasP;
  formatarCabecalho(wp, colunasP.length);
  for (const p of pilotos ?? []) {
    wp.addRow({ nome: p.nome, licenca: p.licenca ?? "", validade: dataExcel(p.validade_licenca), situacao: p.ativo ? "ATIVO" : "INATIVO", whatsapp: p.whatsapp ?? "", pix: p.pix ?? "" });
  }

  const wf = wb.addWorksheet("FORNECEDORES");
  const colunasF = [
    { header: "NOME", key: "nome", width: 36 },
    { header: "CPF / CNPJ", key: "doc", width: 20 },
    { header: "TIPO", key: "tipo", width: 6 },
    { header: "CIDADE", key: "cidade", width: 22 },
  ];
  wf.columns = colunasF;
  formatarCabecalho(wf, colunasF.length);
  for (const f of fornecedores) wf.addRow({ nome: f.nome, doc: f.cpf_cnpj ?? "", tipo: f.tipo, cidade: f.cidade ?? "" });

  if (admin && (usuarios ?? []).length > 0) {
    const wu = wb.addWorksheet("USUÁRIOS");
    const colunasU = [
      { header: "NOME", key: "nome", width: 30 },
      { header: "PERFIL", key: "perfil", width: 16 },
      { header: "ACESSO", key: "ativo", width: 10 },
      { header: "AVISO NO WHATSAPP", key: "whats", width: 18 },
    ];
    wu.columns = colunasU;
    formatarCabecalho(wu, colunasU.length);
    for (const u of usuarios ?? []) wu.addRow({ nome: u.nome, perfil: String(ROTULO_PERFIL[u.perfil as Perfil] ?? u.perfil).toUpperCase(), ativo: u.ativo ? "ATIVO" : "BLOQUEADO", whats: u.avisa_whatsapp ? "SIM" : "NÃO" });
  }

  const subtitulos = [`${aeronave.matricula} · ${socios.length} sócios · ${(pilotos ?? []).length} pilotos · ${fornecedores.length} fornecedores`, "Aeródromos fora: a lista é a da ANAC inteira (busque pelo seletor no app)."];
  return responderPlanilha(request, wb, nomeArquivo("CADASTROS PP-ZNM"), subtitulos, "CADASTROS · PP-ZNM");
}
