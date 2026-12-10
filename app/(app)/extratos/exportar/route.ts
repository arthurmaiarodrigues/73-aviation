import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { listarSocios } from "@/lib/dados/cadastros";
import { extratoDoSocio } from "@/lib/dados/financeiro";
import { DATA_BR, MOEDA, adicionarTotal, dataExcel, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { reais } from "@/lib/formato";
import { lerPeriodo, noPeriodo, rotuloPeriodo } from "@/lib/periodo";
import { emLista, marcadosDaUrl } from "@/lib/marcados";
import { veDados } from "@/lib/tipos";

export const runtime = "nodejs";

const ROTULO_TIPO: Record<string, string> = {
  APORTE: "APORTE",
  PAGOU: "PAGOU DO BOLSO",
  RATEIO: "PARTE NO RATEIO",
  FUNDO: "FUNDO DE RESERVA",
  COMBUSTÍVEL: "COMBUSTÍVEL",
};

/**
 * Extrato do sócio em Excel ou PDF (06/12/2026, Arthur: "coloca o PDF também
 * no extrato dos sócios"). `socio` = um ou mais (repetido); nenhum ou TODOS =
 * todos com movimento. Mais de um: resumo e uma aba por sócio. Com período: linha do saldo que vinha de antes, os
 * lançamentos dentro dele com o saldo correndo e o saldo no fim.
 */
export async function GET(request: Request) {
  const busca = new URL(request.url).searchParams;
  const periodo = lerPeriodo({ de: busca.get("de") ?? undefined, ate: busca.get("ate") ?? undefined });
  const marcados = marcadosDaUrl(busca.getAll("socio"));
  const todos = marcados.length === 0 || marcados.includes("TODOS");
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veDados(usuario.perfil)) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  const socios = await listarSocios();
  const escolhidos = todos ? socios : socios.filter((s) => marcados.includes(s.id));
  if (escolhidos.length === 0) return new NextResponse("Escolha o sócio do extrato.", { status: 400 });

  const extratos = await Promise.all(escolhidos.map(async (s) => ({ socio: s, linhas: await extratoDoSocio(s.id) })));
  const rotulo = rotuloPeriodo(periodo);
  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";
  const resumos: string[] = [];
  const varios = escolhidos.length > 1;
  // Mais de um sócio: a primeira aba é o resumo (uma linha por sócio); cada sócio vem depois.
  const wsResumo = varios ? wb.addWorksheet("RESUMO") : null;
  const tabelaResumo: { socio: string; anterior: number; creditos: number; debitos: number; final: number }[] = [];

  for (const { socio, linhas: completo } of extratos) {
    // Em TODOS, quem não tem nada (ex-sócio sem dinheiro) não ganha aba.
    if (todos && completo.length === 0) continue;
    const dentro = completo.filter((l) => noPeriodo(l.data, periodo)).sort((a, b) => a.data.localeCompare(b.data));
    const anterior = periodo.de ? completo.filter((l) => l.data < periodo.de!).reduce((s, l) => s + (l.credito ?? 0) - (l.debito ?? 0), 0) : 0;
    const creditos = dentro.reduce((s, l) => s + (l.credito ?? 0), 0);
    const debitos = dentro.reduce((s, l) => s + (l.debito ?? 0), 0);
    const final = anterior + creditos - debitos;

    const ws = wb.addWorksheet(socio.apelido.slice(0, 31));
    const colunas = [
      { header: "DATA", key: "data", width: 12, style: { numFmt: DATA_BR } },
      { header: "TIPO", key: "tipo", width: 18 },
      { header: "DESCRIÇÃO", key: "descricao", width: 48 },
      { header: "CRÉDITO", key: "credito", width: 14, style: { numFmt: MOEDA } },
      { header: "DÉBITO", key: "debito", width: 14, style: { numFmt: MOEDA } },
      { header: "SALDO", key: "saldo", width: 14, style: { numFmt: MOEDA } },
    ];
    ws.columns = colunas;
    formatarCabecalho(ws, colunas.length);
    let saldo = anterior;
    if (periodo.de) ws.addRow({ data: dataExcel(periodo.de), tipo: "", descricao: "SALDO ANTES DO PERÍODO", credito: null, debito: null, saldo: anterior });
    for (const l of dentro) {
      saldo += (l.credito ?? 0) - (l.debito ?? 0);
      ws.addRow({
        data: dataExcel(l.data),
        tipo: ROTULO_TIPO[l.tipo] ?? l.tipo,
        descricao: l.descricao,
        credito: l.credito || null,
        debito: l.debito || null,
        saldo: Math.round(saldo * 100) / 100,
      });
    }
    adicionarTotal(ws, [periodo.ate || periodo.de ? "SALDO NO FIM" : "SALDO", null, null, creditos, debitos, Math.round(final * 100) / 100]);
    tabelaResumo.push({ socio: socio.apelido, anterior, creditos, debitos, final });
    resumos.push(
      `${socio.apelido}: ${periodo.de ? `antes ${reais(anterior)} · ` : ""}créditos ${reais(creditos)} · débitos ${reais(debitos)} · saldo ${reais(final)} (${final < 0 ? "deve à sociedade" : final > 0 ? "a sociedade deve a ele" : "zerado"})`,
    );
  }

  if (wsResumo) {
    const colunas = [
      { header: "SÓCIO", key: "socio", width: 16 },
      ...(periodo.de ? [{ header: "SALDO ANTES", key: "anterior", width: 14, style: { numFmt: MOEDA } }] : []),
      { header: "CRÉDITOS", key: "creditos", width: 14, style: { numFmt: MOEDA } },
      { header: "DÉBITOS", key: "debitos", width: 14, style: { numFmt: MOEDA } },
      { header: "SALDO NO FIM", key: "final", width: 14, style: { numFmt: MOEDA } },
      { header: "SITUAÇÃO", key: "situacao", width: 24 },
    ];
    wsResumo.columns = colunas;
    formatarCabecalho(wsResumo, colunas.length);
    for (const r of tabelaResumo) {
      wsResumo.addRow({ ...r, final: Math.round(r.final * 100) / 100, situacao: r.final < -0.004 ? "DEVE À SOCIEDADE" : r.final > 0.004 ? "A SOCIEDADE DEVE A ELE" : "ZERADO" });
    }
    const soma = (k: "anterior" | "creditos" | "debitos" | "final") => Math.round(tabelaResumo.reduce((t, r) => t + r[k], 0) * 100) / 100;
    adicionarTotal(wsResumo, ["TOTAL", ...(periodo.de ? [soma("anterior")] : []), soma("creditos"), soma("debitos"), soma("final")]);
  }

  const assunto = todos ? "EXTRATO DOS SÓCIOS" : `EXTRATO ${emLista(escolhidos.map((s) => s.apelido))}`;
  const subtitulos = [`Período: ${rotulo ?? "desde o início"}`, ...(varios ? [] : resumos)];
  return responderPlanilha(request, wb, nomeArquivo(`${assunto}${rotulo ? ` ${rotulo.replaceAll("/", "-")}` : ""}`), subtitulos, `${assunto} · PP-ZNM`);
}
