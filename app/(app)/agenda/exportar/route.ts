import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { aeronaveAtiva, listarSocios } from "@/lib/dados/cadastros";
import { listarBloqueios, listarReservas, tiposDoPeriodo, type Bloqueio, type Reserva } from "@/lib/dados/agenda";
import { DATA_BR, formatarCabecalho, nomeArquivo } from "@/lib/dados/exportacao";
import { responderPlanilha } from "@/lib/dados/responder-planilha";
import { data as fmtData, mesPorExtenso } from "@/lib/formato";

export const runtime = "nodejs";

const DIA_DA_SEMANA = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
const TIPO_BLOQUEIO: Record<Bloqueio["tipo"], string> = {
  MANUTENCAO: "MANUTENÇÃO",
  DOCUMENTO: "DOCUMENTO VENCIDO",
  FORA_DA_BASE: "FORA DA BASE",
  PILOTO: "PILOTO INDISPONÍVEL",
  OUTRO: "INDISPONÍVEL",
};

const dataUtc = (iso: string) => new Date(`${iso}T12:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Agenda do mês em Excel ou PDF (06/12/2026, Arthur: "coloca o PDF também na
 * agenda"). Dia a dia (quem está com o avião, pedido, bloqueio), as reservas,
 * o direito do mês de cada sócio e os bloqueios. Sem valores: piloto também
 * exporta.
 */
export async function GET(request: Request) {
  const busca = new URL(request.url).searchParams;
  const mesParam = busca.get("mes") ?? "";
  if (!/^\d{4}-\d{2}$/.test(mesParam)) return new NextResponse("Escolha o mês da agenda.", { status: 400 });
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  const primeiro = `${mesParam}-01`;
  const fimDoMes = new Date(Date.UTC(Number(mesParam.slice(0, 4)), Number(mesParam.slice(5, 7)), 0, 12));
  const ultimo = iso(fimDoMes);
  const aeronave = await aeronaveAtiva();
  const [reservas, bloqueios, socios] = await Promise.all([listarReservas(aeronave.id, primeiro, ultimo), listarBloqueios(aeronave.id, primeiro, ultimo), listarSocios({ somenteAtivos: true })]);

  const wb = new ExcelJS.Workbook();
  wb.creator = "73 Aviation";
  const noDia = <T extends { inicio: string; fim: string }>(lista: T[], dia: string) => lista.filter((x) => x.inicio.slice(0, 10) <= dia && x.fim.slice(0, 10) >= dia);
  const quem = (r: Reserva) => `${r.socio}${r.pendente ? " (PEDIDO)" : ""}`;

  // 1. Dia a dia.
  const wd = wb.addWorksheet("DIA A DIA");
  const colunasDia = [
    { header: "DATA", key: "data", width: 12, style: { numFmt: DATA_BR } },
    { header: "DIA", key: "dia", width: 6 },
    { header: "COM O AVIÃO", key: "quem", width: 24 },
    { header: "DESTINO / MOTIVO", key: "destino", width: 30 },
    { header: "INDISPONÍVEL", key: "bloqueio", width: 40 },
  ];
  wd.columns = colunasDia;
  formatarCabecalho(wd, colunasDia.length);
  for (let d = dataUtc(primeiro); d <= fimDoMes; d.setUTCDate(d.getUTCDate() + 1)) {
    const dia = iso(d);
    const rs = noDia(reservas, dia);
    const bs = noDia(bloqueios, dia);
    wd.addRow({
      data: new Date(`${dia}T12:00:00Z`),
      dia: DIA_DA_SEMANA[d.getUTCDay()],
      quem: rs.map(quem).join(" · ") || (bs.length ? "" : "LIVRE"),
      destino: rs.map((r) => r.destino ?? r.motivo ?? "").filter(Boolean).join(" · "),
      bloqueio: bs.map((b) => `${TIPO_BLOQUEIO[b.tipo]}${b.motivo ? `: ${b.motivo}` : ""}`).join(" · "),
    });
  }

  // 2. Reservas do mês.
  const wr = wb.addWorksheet("RESERVAS");
  const colunasRes = [
    { header: "SÓCIO", key: "socio", width: 16 },
    { header: "DE", key: "inicio", width: 12, style: { numFmt: DATA_BR } },
    { header: "ATÉ", key: "fim", width: 12, style: { numFmt: DATA_BR } },
    { header: "DIAS", key: "dias", width: 6 },
    { header: "BLOCO", key: "bloco", width: 22 },
    { header: "DESTINO / MOTIVO", key: "destino", width: 30 },
    { header: "SITUAÇÃO", key: "situacao", width: 30 },
  ];
  wr.columns = colunasRes;
  formatarCabecalho(wr, colunasRes.length);
  if (reservas.length === 0) wr.addRow({ socio: "NENHUMA RESERVA NO MÊS" });
  for (const r of reservas) {
    const dias = Math.round((dataUtc(r.fim.slice(0, 10)).getTime() - dataUtc(r.inicio.slice(0, 10)).getTime()) / 86_400_000) + 1;
    wr.addRow({
      socio: r.socio,
      inicio: new Date(`${r.inicio.slice(0, 10)}T12:00:00Z`),
      fim: new Date(`${r.fim.slice(0, 10)}T12:00:00Z`),
      dias,
      bloco: tiposDoPeriodo(r.inicio.slice(0, 10), r.fim.slice(0, 10)).map((t) => (t === "SEMANA" ? "SEMANA" : "FIM DE SEMANA")).join(" + "),
      destino: r.destino ?? r.motivo ?? "",
      situacao: r.pendente
        ? `PEDIDO${r.feriado ? " (FERIADO)" : ""} — ${r.respostas.map((x) => `${x.apelido} ${x.concorda ? "OK" : "PRECISA"}`).join(", ") || "sem respostas"}`
        : "CONFIRMADA",
    });
  }

  // 3. Direito do mês: uma semana (seg–qui) e um fim de semana (sex–dom) por sócio.
  const doMes = reservas.filter((r) => !r.pendente && r.inicio.slice(0, 7) === mesParam);
  const usou = (socioId: string, tipo: "SEMANA" | "FDS") => doMes.find((r) => r.socio_id === socioId && tiposDoPeriodo(r.inicio.slice(0, 10), r.fim.slice(0, 10)).includes(tipo));
  const periodo = (r: Reserva | undefined) => (r ? `USADA: ${fmtData(r.inicio.slice(0, 10))}${r.fim !== r.inicio ? ` A ${fmtData(r.fim.slice(0, 10))}` : ""}` : "LIVRE");
  const wdir = wb.addWorksheet("DIREITO DO MÊS");
  const colunasDir = [
    { header: "SÓCIO", key: "socio", width: 16 },
    { header: "SEMANA (SEG–QUI)", key: "semana", width: 30 },
    { header: "FIM DE SEMANA (SEX–DOM)", key: "fds", width: 30 },
  ];
  wdir.columns = colunasDir;
  formatarCabecalho(wdir, colunasDir.length);
  for (const s of socios) wdir.addRow({ socio: s.apelido, semana: periodo(usou(s.id, "SEMANA")), fds: periodo(usou(s.id, "FDS")) });

  // 4. Bloqueios que tocam o mês.
  if (bloqueios.length > 0) {
    const wb2 = wb.addWorksheet("INDISPONÍVEL");
    const colunasBl = [
      { header: "DE", key: "inicio", width: 12, style: { numFmt: DATA_BR } },
      { header: "ATÉ", key: "fim", width: 12, style: { numFmt: DATA_BR } },
      { header: "TIPO", key: "tipo", width: 22 },
      { header: "MOTIVO", key: "motivo", width: 44 },
    ];
    wb2.columns = colunasBl;
    formatarCabecalho(wb2, colunasBl.length);
    for (const b of bloqueios) {
      wb2.addRow({ inicio: new Date(`${b.inicio.slice(0, 10)}T12:00:00Z`), fim: new Date(`${b.fim.slice(0, 10)}T12:00:00Z`), tipo: TIPO_BLOQUEIO[b.tipo], motivo: b.motivo ?? "" });
    }
  }

  const titulo = mesPorExtenso(primeiro);
  const pedidos = reservas.filter((r) => r.pendente).length;
  const subtitulos = [
    `Mês: ${titulo} · ${reservas.length - pedidos} ${reservas.length - pedidos === 1 ? "reserva confirmada" : "reservas confirmadas"}${pedidos ? ` · ${pedidos} ${pedidos === 1 ? "pedido aguardando" : "pedidos aguardando"}` : ""}${bloqueios.length ? ` · ${bloqueios.length} ${bloqueios.length === 1 ? "período indisponível" : "períodos indisponíveis"}` : ""}`,
    "Cada sócio tem por mês uma semana (seg–qui) e um fim de semana (sex–dom); usado o direito, a reserva vira pedido aos outros sócios.",
  ];
  return responderPlanilha(request, wb, nomeArquivo(`AGENDA ${titulo.toUpperCase()} PP-ZNM`), subtitulos, `AGENDA · ${titulo.toUpperCase()} · PP-ZNM`);
}
