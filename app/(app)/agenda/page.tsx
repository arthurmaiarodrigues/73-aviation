import type { Metadata } from "next";
import { Exportar } from "@/components/exportar";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Lock, ScrollText } from "lucide-react";

import { exigirSessao } from "@/lib/perfil";
import { aeronaveAtiva, aerodromosRecentes, listarSocios } from "@/lib/dados/cadastros";
import {
  ROTULO_BLOQUEIO,
  garantirEscolhaAberta,
  listarBloqueios,
  listarReservas,
  listarSemanas,
  mesAnterior,
  mesSeguinte,
  pedidosPendentes,
  direitosDoMes,
  type Bloqueio,
  type Reserva,
  type Semana,
} from "@/lib/dados/agenda";
import { data as fmtData, hoje, mesPorExtenso } from "@/lib/formato";
import { cn } from "@/lib/utils";
import { Alerta } from "@/components/ui/alerta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BotaoAcao } from "./botoes";
import { ListaOrdenavel } from "@/components/lista-ordenavel";
import { FormularioBloqueio, FormularioEditarReserva, FormularioIndisponivel, FormularioReserva } from "./formularios";

export const metadata: Metadata = { title: "Agenda" };

const DIAS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

function addDias(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export default async function PaginaAgenda({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const busca = await searchParams;
  const usuario = await exigirSessao();
  const aeronave = await aeronaveAtiva();
  const h = hoje();
  const mes = /^\d{4}-\d{2}$/.test(busca.mes ?? "") ? `${busca.mes}-01` : `${h.slice(0, 7)}-01`;
  const socioLogado = usuario.socioId;
  const admin = usuario.perfil === "admin";
  const piloto = usuario.perfil === "piloto";

  await garantirEscolhaAberta(aeronave.id);

  const semanas = await listarSemanas(aeronave.id, mes);
  const de = semanas[0]?.inicio ?? mes;
  const ate = semanas[semanas.length - 1]?.fim ?? mes;
  const [reservas, bloqueios, socios, aerodromos, pedidos, partes] = await Promise.all([
    listarReservas(aeronave.id, de, ate),
    listarBloqueios(aeronave.id, de, ate),
    listarSocios({ somenteAtivos: true }),
    aerodromosRecentes(aeronave.id),
    pedidosPendentes(aeronave.id),
    direitosDoMes(aeronave.id, mes),
  ]);

  // O admin e o piloto marcam em nome de um sócio (o piloto sempre escolhe — v57).
  const pilotoReserva = piloto && Boolean(usuario.pilotoId);
  const opcoesSocios = admin || pilotoReserva ? socios.map((so) => ({ id: so.id, apelido: so.apelido })) : undefined;
  const podeReservar = Boolean(socioLogado) || admin || pilotoReserva;
  const podeMexer = (r: { socio_id: string; autor_id: string | null }) => r.socio_id === socioLogado || admin || (pilotoReserva && r.autor_id === usuario.id);
  // Direito do mês: a parte de cada sócio nos dias seg–qui e sex–dom, pela cota (v55).
  const corDe = new Map(socios.map((so) => [so.id, so.cor]));
  const fracao = (p: number) => (Math.abs(p - 1 / 3) < 0.01 ? "1/3" : Math.abs(p - 0.25) < 0.01 ? "1/4" : Math.abs(p - 0.5) < 0.01 ? "1/2" : `${(p * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
  const dias = (n: number) => `${n} ${n === 1 ? "dia" : "dias"}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Agenda</h1>
          <p className="text-sm text-marinho-300">Cada sócio tem no mês a sua parte dos dias de semana (seg–qui) e dos dias de fim de semana (sex–dom), pela cota, e marca quando quiser, por ordem de chegada. Passou da parte, a reserva vira pedido com o OK dos outros.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button asChild variant="fantasma" size="icone">
            <Link href={`/agenda?mes=${mesAnterior(mes).slice(0, 7)}`} aria-label="Mês anterior">
              <ChevronLeft />
            </Link>
          </Button>
          <span className="min-w-40 text-center text-lg font-semibold">{mesPorExtenso(mes)}</span>
          <Button asChild variant="fantasma" size="icone">
            <Link href={`/agenda?mes=${mesSeguinte(mes).slice(0, 7)}`} aria-label="Mês seguinte">
              <ChevronRight />
            </Link>
          </Button>
          <span className="ml-2">
            <Exportar
              rota="/agenda/exportar"
              titulo="Exportar a agenda"
              descricao="Dia a dia (quem está com o avião), as reservas, o direito do mês de cada sócio e as indisponibilidades."
              periodo={{ modo: "mes", mes: mes.slice(0, 7) }}
            />
          </span>
        </div>
      </div>

      {/* Pedidos aguardando os sócios */}
      {pedidos.length > 0 && (
        <Card className="border-atencao">
          <CardHeader>
            <CardTitle className="text-lg">Pedidos aguardando resposta</CardTitle>
            <CardDescription>
              Reserva que passa da parte do sócio nos dias do mês. Qualquer &quot;preciso do avião&quot; cancela; todos concordando,
              confirma. Sem ninguém responder em 48 h, confirma sozinha — menos em feriado, que exige o OK de todos.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-marinho-100 text-sm dark:divide-marinho-300">
              {pedidos.map((p) => {
                const minha = p.socio_id === socioLogado;
                const respondi = p.respostas.find((r) => r.socio_id === socioLogado);
                const outros = socios.filter((so) => so.id !== p.socio_id);
                return (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="size-3 rounded-full" style={{ background: p.cor }} />
                    <span className="font-semibold">{p.socio}</span>
                    <span>
                      {fmtData(p.inicio)}
                      {p.fim !== p.inicio ? ` – ${fmtData(p.fim)}` : ""}
                    </span>
                    {p.destino && <span className="text-marinho-300">→ {p.destino}</span>}
                    {p.feriado && <Badge variant="atencao">feriado · precisa de todos</Badge>}
                    <span className="text-xs text-marinho-300">
                      {outros.map((so) => {
                        const r = p.respostas.find((x) => x.socio_id === so.id);
                        return `${so.apelido}: ${r ? (r.concorda ? "concorda" : "precisa") : "—"}`;
                      }).join(" · ")}
                    </span>
                    {!minha && socioLogado && !respondi && (
                      <>
                        <BotaoAcao acao="concordar" id={p.id} rotulo="Concordo" variant="secundario" />
                        <BotaoAcao acao="precisar" id={p.id} rotulo="Preciso do avião" variant="fantasma" confirmar="Isso cancela o pedido do sócio. Confirma?" />
                      </>
                    )}
                    {minha && <Badge variant="info">seu pedido</Badge>}
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* Calendário */}
      <Calendario semanas={semanas} reservas={reservas} bloqueios={bloqueios} hoje={h} meuSocioId={socioLogado} />

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Direito do mês */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Direito do mês</CardTitle>
            <CardDescription>
              {partes[0]
                ? `Cada sócio tem ${fracao(partes[0].parte)} dos dias do mês: ${dias(partes[0].semana_direito)} de seg a qui e ${dias(partes[0].fds_direito)} de sex a dom, nas datas que quiser. Passou disso, a reserva vira pedido aos outros.`
                : "Cada sócio tem a sua parte dos dias do mês, pela cota. Passou disso, a reserva vira pedido aos outros."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {partes.map((d) => {
                const sobraS = Math.max(0, d.semana_direito - d.semana_usados);
                const sobraF = Math.max(0, d.fds_direito - d.fds_usados);
                return (
                  <li key={d.socio_id} className="flex flex-wrap items-center gap-2">
                    <span className="size-3 rounded-full" style={{ background: corDe.get(d.socio_id) }} />
                    <span className="font-semibold">{d.apelido}</span>
                    <Badge variant={sobraS > 0 ? "neutro" : "ok"}>
                      seg–qui {d.semana_usados} de {d.semana_direito}
                    </Badge>
                    <Badge variant={sobraF > 0 ? "neutro" : "ok"}>
                      sex–dom {d.fds_usados} de {d.fds_direito}
                    </Badge>
                    <span className="text-xs text-marinho-300">
                      {sobraS + sobraF > 0 ? `ainda pode marcar ${dias(sobraS)} de semana e ${dias(sobraF)} de fim de semana` : "usou a parte do mês"}
                    </span>
                  </li>
                );
              })}
              {partes.length === 0 && <li className="text-marinho-300">Não foi possível calcular a parte de cada sócio.</li>}
            </ul>
          </CardContent>
        </Card>

        {/* Reservas */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Reservas do mês</CardTitle>
            <CardDescription>Cabendo na sua parte dos dias do mês, a reserva confirma na hora. Passou: vira pedido aos outros sócios. Até 60 dias à frente.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {podeReservar ? <FormularioReserva hoje={h} aerodromos={aerodromos} socios={opcoesSocios} meuSocioId={socioLogado} escolherSocio={pilotoReserva} /> : <p className="text-sm text-marinho-300">Só sócio reserva.</p>}
            <ListaOrdenavel
              className="divide-y divide-marinho-100 text-sm dark:divide-marinho-300"
              opcoes={[
                { chave: "inicio", rotulo: "Como vem (por data)" },
                { chave: "inicio", rotulo: "Data — mais distante primeiro", sentido: "desc" },
                { chave: "socio", rotulo: "Sócio (A–Z)", sentido: "asc" },
                { chave: "pedido", rotulo: "Pedidos aguardando primeiro", sentido: "asc" },
              ]}
            >
              {reservas.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2" data-ordem-inicio={r.inicio} data-ordem-socio={r.socio} data-ordem-pedido={r.pendente ? 0 : 1}>
                  <span className="size-3 rounded-full" style={{ background: r.cor }} />
                  <span className="font-semibold">{r.socio}</span>
                  <span>
                    {fmtData(r.inicio)}
                    {r.fim !== r.inicio ? ` – ${fmtData(r.fim)}` : ""}
                  </span>
                  {r.destino && <span className="text-marinho-300">→ {r.destino}</span>}
                  {r.origem === "SEMANA" && <Badge variant="neutro">bloco</Badge>}
                  {r.pendente && <Badge variant="atencao">pedido aguardando</Badge>}
                  {podeMexer(r) && r.fim >= h && (
                    <BotaoAcao acao="cancelar" id={r.id} rotulo="Cancelar" variant="fantasma" confirmar="Cancelar esta reserva?" />
                  )}
                  {podeMexer(r) && r.fim >= h && (
                    <details className="basis-full">
                      <summary className="cursor-pointer text-xs font-semibold text-laranja-700">editar</summary>
                      <FormularioEditarReserva
                        reserva={{ id: r.id, inicio: r.inicio, fim: r.fim, destino: r.destino, motivo: r.motivo, socio_id: r.socio_id }}
                        aerodromos={aerodromos}
                        socios={admin ? opcoesSocios : undefined}
                      />
                    </details>
                  )}
                </li>
              ))}
              {reservas.length === 0 && <li className="py-2 text-marinho-300">Nenhuma reserva no mês.</li>}
            </ListaOrdenavel>
          </CardContent>
        </Card>
      </div>

      {/* Bloqueios (admin) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Lock className="size-4" /> Avião indisponível
          </CardTitle>
          <CardDescription>Manutenção, documento vencido, avião fora da base, piloto indisponível. Bloqueio vence reserva.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {admin && <FormularioBloqueio hoje={h} />}
          {(piloto || admin) && (
            <details className="rounded border border-dashed border-marinho-300 p-3" open={piloto}>
              <summary className="cursor-pointer text-sm font-semibold text-laranja-700">Não vou estar disponível (recesso, férias, compromisso)</summary>
              <div className="mt-3">
                <FormularioIndisponivel hoje={h} />
              </div>
            </details>
          )}
          <ListaOrdenavel
            className="divide-y divide-marinho-100 text-sm dark:divide-marinho-300"
            opcoes={[
              { chave: "inicio", rotulo: "Como vem (por data)" },
              { chave: "inicio", rotulo: "Data — mais distante primeiro", sentido: "desc" },
              { chave: "tipo", rotulo: "Tipo (A–Z)", sentido: "asc" },
            ]}
          >
            {bloqueios.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2 py-2" data-ordem-inicio={b.inicio} data-ordem-tipo={ROTULO_BLOQUEIO[b.tipo]}>
                <Badge variant="erro">{ROTULO_BLOQUEIO[b.tipo]}</Badge>
                <span>
                  {fmtData(b.inicio)}
                  {b.fim !== b.inicio ? ` – ${fmtData(b.fim)}` : ""}
                </span>
                <span className="text-marinho-300">{b.motivo}</span>
                {admin && b.tipo !== "PILOTO" && <BotaoAcao acao="removerBloqueio" id={b.id} rotulo="Remover" variant="fantasma" confirmar="Liberar o avião neste período?" />}
                {b.tipo === "PILOTO" && (admin || (piloto && b.piloto_id === usuario.pilotoId)) && (
                  <BotaoAcao acao="liberarIndisponivel" id={b.id} rotulo="Estou disponível" variant="fantasma" confirmar="Liberar estes dias?" />
                )}
              </li>
            ))}
            {bloqueios.length === 0 && <li className="py-2 text-marinho-300">Nenhum bloqueio no mês.</li>}
          </ListaOrdenavel>
        </CardContent>
      </Card>

      {/* Regras */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <ScrollText className="size-4" /> Regras de uso
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>Cada sócio tem no mês <strong>a sua parte dos dias</strong>, pela cota (hoje 1/3): dos <strong>dias de seg a qui</strong> e dos <strong>dias de sex a dom</strong>, contados separados e arredondados. Não existe semana de ninguém: você marca os dias que quiser.</li>
            <li><strong>Quem marca primeiro leva.</strong> Cabendo na sua parte daquele mês, a reserva confirma na hora.</li>
            <li>Cada dia de seg a qui reservado conta na parte de <strong>semana</strong>; cada dia de sex a dom, na de <strong>fim de semana</strong>. Uma reserva que passa de um mês para o outro conta os dias em cada mês.</li>
            <li>Passou da sua parte? A reserva é um <strong>pedido</strong>: os outros recebem aviso. Qualquer &quot;preciso do avião&quot; cancela; sem resposta em 48 h, confirma.</li>
            <li><strong>Feriado prolongado, Natal e Ano Novo</strong> só confirmam com o &quot;concordo&quot; de todos os outros sócios.</li>
            <li>Reservas só até <strong>60 dias</strong> à frente e no máximo 30 dias seguidos.</li>
            <li>Dia não usado no mês <strong>não acumula</strong>. Cancelar a reserva devolve os dias à sua parte.</li>
            <li>Manutenção, documento vencido e piloto indisponível <strong>bloqueiam</strong> a agenda e vencem qualquer reserva.</li>
          </ol>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-3 text-xs text-marinho-300">
        {socios.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1">
            <span className="size-3 rounded-full" style={{ background: s.cor }} /> {s.apelido}
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <span className="size-3 rounded bg-erro/70" /> indisponível
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="size-3 rounded border border-dashed border-marinho-300" /> pedido aguardando
        </span>
      </div>
    </div>
  );
}

/** Uma linha por semana civil (seg–dom), com os dois blocos: seg–qui e sex–dom. */
function Calendario({
  semanas,
  reservas,
  bloqueios,
  hoje,
  meuSocioId,
}: {
  semanas: Semana[];
  reservas: Reserva[];
  bloqueios: Bloqueio[];
  hoje: string;
  meuSocioId: string | null;
}) {
  if (semanas.length === 0) return null;
  const mes = semanas[0].mes.slice(0, 7);
  const segundas = [...new Set(semanas.map((s) => (s.tipo === "SEMANA" ? s.inicio : addDias(s.inicio, -4))))].sort();

  return (
    <div className="overflow-x-auto rounded-lg border border-marinho-100 dark:border-marinho-300">
      <table className="w-full min-w-[640px] border-collapse text-xs">
        <thead className="bg-areia-200 dark:bg-marinho-700">
          <tr>
            <th className="w-40 px-2 py-2 text-left font-semibold uppercase tracking-wide text-marinho-300">Semana</th>
            {DIAS.map((d) => (
              <th key={d} className="px-1 py-2 text-center font-semibold uppercase tracking-wide text-marinho-300">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {segundas.map((seg) => {
            const semana = semanas.find((s) => s.tipo === "SEMANA" && s.inicio === seg);
            const fds = semanas.find((s) => s.tipo === "FDS" && s.inicio === addDias(seg, 4));
            return (
              <tr key={seg} className="border-t border-marinho-100 dark:border-marinho-300">
                <td className="px-2 py-2 align-top">
                  <div className="text-[11px] font-semibold leading-tight">
                    {fmtData(seg)} – {fmtData(addDias(seg, 6))}
                  </div>
                  <div className="text-[10px] text-marinho-300">seg–qui · sex–dom</div>
                </td>
                {Array.from({ length: 7 }, (_, i) => addDias(seg, i)).map((dia, i) => {
                  const bloco = i < 4 ? semana : fds;
                  const b = bloqueios.find((x) => dia >= x.inicio && dia <= x.fim);
                  const r = reservas.find((x) => !x.pendente && dia >= x.inicio && dia <= x.fim);
                  const pedido = reservas.find((x) => x.pendente && dia >= x.inicio && dia <= x.fim);
                  const foraDoMes = dia.slice(0, 7) !== mes;
                  const passado = dia < hoje;
                  return (
                    <td
                      key={dia}
                      className={cn(
                        "h-16 w-[12%] border-l border-marinho-100 p-1 align-top dark:border-marinho-300",
                        i === 4 && "border-l-2 border-l-marinho-300",
                        foraDoMes && "opacity-40",
                        passado && "bg-areia-200/60 dark:bg-marinho-700/40",
                        dia === hoje && "ring-2 ring-inset ring-laranja",
                      )}
                      style={!b && bloco?.socio_id && !r ? { boxShadow: `inset 0 3px 0 ${bloco.cor}` } : undefined}
                    >
                      <div className="tabular text-right text-marinho-300">{Number(dia.slice(8, 10))}</div>
                      {b ? (
                        <div className="mt-1 rounded bg-erro/80 px-1 py-0.5 text-[10px] font-semibold leading-tight text-areia" title={b.motivo}>
                          {ROTULO_BLOQUEIO[b.tipo]}
                        </div>
                      ) : r ? (
                        <div className="mt-1 rounded px-1 py-0.5 text-[10px] font-semibold leading-tight text-areia" style={{ background: r.cor }} title={r.motivo ?? undefined}>
                          {r.socio}
                          {r.destino ? ` → ${r.destino}` : ""}
                        </div>
                      ) : pedido ? (
                        <div className="mt-1 rounded border border-dashed px-1 py-0.5 text-[10px] font-semibold leading-tight" style={{ borderColor: pedido.cor, color: pedido.cor }} title="pedido aguardando os sócios">
                          {pedido.socio}?
                        </div>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
