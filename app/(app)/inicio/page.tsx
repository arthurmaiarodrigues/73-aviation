import type { Metadata } from "next";
import Link from "next/link";
import { Camera, Fuel, PlaneTakeoff, Receipt } from "lucide-react";

import { Suspense } from "react";
import { after } from "next/server";

import { exigirSessao } from "@/lib/perfil";
import { aeronaveAtiva, listarSocios } from "@/lib/dados/cadastros";
import { horasPorSocio, horasPorSocioNoMes, listarVoos, ondeEstaAviao, trecho, ultimoHorimetro, vooEmAberto } from "@/lib/dados/voos";
import { saldoDoCaixa, saldoDoFundo, saldosDosSocios } from "@/lib/dados/financeiro";
import { ciclosRevisao, listarPlano, resumoManutencao } from "@/lib/dados/manutencao";
import { listarReembolsos } from "@/lib/dados/reembolsos";
import { listarAnotacoes } from "@/lib/dados/anotacoes";
import { listarContas } from "@/lib/dados/contas";
import { ROTULO_BLOQUEIO, agendaDoDia, garantirEscolhaAberta, mesSeguinte, pedidosPendentes, proximasReservas, reservasSemVoo } from "@/lib/dados/agenda";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { reenviarWhatsappPendentes } from "@/lib/whatsapp";
import { BotaoAcao } from "@/app/(app)/agenda/botoes";
import { data as fmtData, horas as fmtHoras, horimetro as fmtHorimetro, hoje, inicioDoMes, mesPorExtenso, reais, trimestreDe } from "@/lib/formato";
import { veDados, podeLancar } from "@/lib/tipos";
import { cn } from "@/lib/utils";
import { Alerta } from "@/components/ui/alerta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AbasHoras, AbasHorasVazio } from "./abas-horas";
import { AtivarAvisos } from "@/components/ativar-avisos";

export const metadata: Metadata = { title: "Início" };

export default async function PaginaInicio({ searchParams }: { searchParams: Promise<{ "sem-acesso"?: string; horas_de?: string; horas_ate?: string }> }) {
  const busca = await searchParams;
  // Aba "Período" das horas: datas escolhidas na tela (AAAA-MM-DD).
  const dataValida = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
  const horasDe = dataValida(busca.horas_de);
  const horasAte = dataValida(busca.horas_ate);
  const periodoHoras = horasDe && horasAte ? (horasDe <= horasAte ? { de: horasDe, ate: horasAte } : { de: horasAte, ate: horasDe }) : null;
  const usuario = await exigirSessao();
  const aeronave = await aeronaveAtiva();
  const mes = inicioDoMes(hoje());
  const valores = veDados(usuario.perfil);
  const lancar = podeLancar(usuario.perfil);

  const [ultimo, aberto, local, pendentes, ultimosVoos, socios] = await Promise.all([
    ultimoHorimetro(aeronave.id),
    vooEmAberto(aeronave.id),
    ondeEstaAviao(aeronave.id),
    listarVoos(aeronave.id, { pendentes: true }, 20),
    listarVoos(aeronave.id, {}, 5),
    listarSocios({ somenteAtivos: true }),
  ]);
  const [saldos, caixa, fundo, contas] = valores
    ? await Promise.all([saldosDosSocios(), saldoDoCaixa(), saldoDoFundo(aeronave.id), listarContas(aeronave.id, { abertas: true })])
    : [[], null, null, []];
  // Contas a pagar que já venceram ou vencem nos próximos 7 dias.
  const contasAlerta = contas.filter((c) => c.situacao === "VENCIDA" || c.situacao === "VENCE_EM_BREVE");

  // Abrir a escolha do mês, avisar reserva sem voo e resolver pedidos não é
  // coisa que a tela precise esperar: roda depois de responder (Next after).
  // Dentro do after() não dá para ler os cookies da sessão: usa a chave do
  // servidor, como o disparo agendado (/api/cron/avisos) — as RPCs da agenda
  // são security definer.
  after(() => garantirEscolhaAberta(aeronave.id, criarClienteAdmin() as unknown as Parameters<typeof garantirEscolhaAberta>[1]));
  // WhatsApp que falhou porque o modelo ainda estava em análise na Meta.
  after(() => reenviarWhatsappPendentes());

  const mesProximo = mesSeguinte(mes);
  const [
    diaHoje,
    reservasProximas,
    manutencao,
    anotacoes,
    semVooTodas,
    reembolsosTodos,
    pedidos,
  ] = await Promise.all([
    agendaDoDia(aeronave.id, hoje()),
    proximasReservas(aeronave.id, 5),
    resumoManutencao(aeronave.id),
    listarAnotacoes(aeronave.id, 50),
    reservasSemVoo(aeronave.id),
    listarReembolsos(aeronave.id, {
      pendentes: true,
      socioId: usuario.perfil === "socio" ? (usuario.socioId ?? undefined) : undefined,
      confirmados: usuario.perfil === "socio",
    }),
    pedidosPendentes(aeronave.id),
  ]);
  const anotacoesAbertas = anotacoes.filter((a) => !a.resolvida_em);
  // Pedido de outro sócio esperando a minha palavra (o sócio não abre a agenda todo dia).
  const pedidosParaMim = usuario.socioId
    ? pedidos.filter((x) => x.socio_id !== usuario.socioId && !x.respostas.some((r) => r.socio_id === usuario.socioId))
    : [];
  // Reservas que terminaram sem voo: o piloto lança ou marca não realizada; o sócio dono também vê.
  const semVoo = semVooTodas.filter((r) => usuario.perfil !== "socio" || r.socio_id === usuario.socioId);
  const reembolsosAConferir = reembolsosTodos.filter((r) => r.status === "PENDENTE");
  const reembolsosPendentes = reembolsosTodos.filter((r) => r.status !== "PENDENTE");
  // reembolso de todos: o sócio deve só a parte dele
  const totalReembolsos = reembolsosPendentes.reduce(
    (t, r) => t + (usuario.perfil === "socio" && r.socio_id === null ? (r.partes.find((x) => x.socio_id === usuario.socioId)?.valor ?? 0) : r.valor),
    0,
  );

  const meuSaldo = saldos.find((s) => s.socio_id === usuario.socioId);
  // perna em curso do voo aberto (ida e volta: SNTF → X → SNTF)
  const pontosAberto = aberto ? [aberto.origem ?? "?", ...aberto.escalas, aberto.destino ?? "?"] : [];
  const pernaAberta = aberto ? Math.min(aberto.pernas_concluidas, aberto.escalas.length) : 0;
  const pousoEm = aberto ? pontosAberto[pernaAberta + 1] : "";
  const podePousar = Boolean(aberto && (aberto.autor_id === usuario.id || usuario.perfil === "admin"));
  // Avião fora da base (último voo fechado pousou noutro lugar): o próximo voo é a volta.
  const base = aeronave.base_icao ?? "SNTF";
  const foraDaBase = !aberto && local?.destino && local.destino !== base ? local : null;
  const pendentesReais = pendentes.filter((v) => !(v.horimetro_final === null && v.horimetro_inicial !== null && v.id === aberto?.id));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Olá, {usuario.socioApelido ?? usuario.nome.split(" ")[0]}</h1>
          <p className="text-sm text-marinho-300">
            {aeronave.matricula} · {aeronave.modelo} · horímetro {fmtHorimetro(ultimo)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {lancar && (
            <Button asChild size="campo" className="w-auto">
              <Link href={podePousar && aberto ? `/voos/${aberto.id}` : "/voos/novo"}>
                <Camera /> {podePousar ? `Pousei em ${pousoEm}` : foraDaBase ? `Registrar a volta de ${foraDaBase.destino}` : "Registrar voo"}
              </Link>
            </Button>
          )}
          <Button asChild variant="secundario">
            <Link href="/combustivel">
              <Fuel /> Abastecer
            </Link>
          </Button>
          {valores && lancar && (
            <>
              <Button asChild variant="secundario">
                <Link href="/despesas/nova">
                  <Receipt /> Despesa
                </Link>
              </Button>
            </>
          )}
        </div>
      </div>

      {busca["sem-acesso"] && <Alerta tom="atencao">Essa tela é só para sócios e administrador.</Alerta>}
      <AtivarAvisos />

      {/* Disponibilidade: voo em aberto > bloqueio > reserva > semana > livre */}
      <Card className={cn(aberto || foraDaBase || diaHoje?.bloqueio_id ? "border-atencao" : "border-ok")}>
        <CardContent className="flex flex-wrap items-center gap-4 p-5">
          <PlaneTakeoff className={cn("size-8", aberto || foraDaBase || diaHoje?.bloqueio_id ? "text-atencao" : "text-ok")} />
          <div className="flex-1">
            {foraDaBase ? (
              <>
                <p className="font-semibold">Avião em {foraDaBase.destino} — {foraDaBase.socio ?? "sociedade"}</p>
                <p className="text-sm text-marinho-300">
                  Pousou lá em {fmtData(foraDaBase.data)} ({trecho(foraDaBase)}). A volta para {base} ainda não foi registrada.
                </p>
                <Link href="/voos/novo" className="mt-1 inline-block text-sm font-semibold text-laranja-700">
                  Registrar a volta {foraDaBase.destino} → {base} →
                </Link>
              </>
            ) : aberto ? (
              <>
                <p className="font-semibold">Avião em voo — {aberto.socio ?? "sociedade"}</p>
                <p className="text-sm text-marinho-300">
                  {aberto.escalas.length > 0
                    ? `Perna ${pernaAberta + 1} de ${aberto.escalas.length + 1}: ${pontosAberto[pernaAberta]} → ${pousoEm}`
                    : `Decolou de ${aberto.origem ?? "?"}${aberto.destino ? ` para ${aberto.destino}` : ""}`}{" "}
                  em {fmtData(aberto.data)}. Pouso ainda não registrado.
                </p>
                {podePousar && (
                  <Link href={`/voos/${aberto.id}`} className="mt-1 inline-block text-sm font-semibold text-laranja-700">
                    Pousei em {pousoEm} →
                  </Link>
                )}
              </>
            ) : diaHoje?.bloqueio_id ? (
              <>
                <p className="font-semibold">Avião indisponível — {ROTULO_BLOQUEIO[diaHoje.bloqueio_tipo ?? "OUTRO"]}</p>
                <p className="text-sm text-marinho-300">{diaHoje.bloqueio_motivo}</p>
              </>
            ) : diaHoje?.reserva_id ? (
              <>
                <p className="font-semibold">Hoje o avião é de {diaHoje.reserva_socio}</p>
                <p className="text-sm text-marinho-300">
                  Reservado{diaHoje.reserva_destino ? ` para ${diaHoje.reserva_destino}` : ""}
                  {diaHoje.reserva_origem === "SEMANA" ? " (semana dele)" : ""}.
                </p>
              </>
            ) : diaHoje?.semana_socio ? (
              <>
                <p className="font-semibold">Semana de {diaHoje.semana_socio} — sem reserva hoje</p>
                <p className="text-sm text-marinho-300">O titular tem preferência; combine com ele antes de usar.</p>
              </>
            ) : (
              <>
                <p className="font-semibold">Avião disponível na base</p>
                <p className="text-sm text-marinho-300">Ninguém reservou hoje. Quem reservar primeiro fica com ele.</p>
              </>
            )}
            {reservasProximas.length > 0 && (
              <p className="mt-2 text-xs text-marinho-300">
                Próximas: {reservasProximas.map((r) => `${fmtData(r.inicio)} ${r.socio}${r.destino ? ` → ${r.destino}` : ""}`).join(" · ")}
                {" · "}
                <Link href="/agenda" className="text-laranja-700 hover:underline">agenda</Link>
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Manutenção e documentos */}
      {(manutencao.proximo || manutencao.documentosAlerta.length > 0 || (manutencao.semRegistro > 0 && usuario.perfil === "admin")) && (
        <Alerta tom={manutencao.proximo?.situacao === "VENCIDO" || manutencao.documentosAlerta.some((d) => d.situacao === "VENCIDO") ? "erro" : manutencao.proximo?.situacao === "AVISO" || manutencao.documentosAlerta.length > 0 ? "atencao" : "info"}>
          {manutencao.proximo && (
            <p>
              <span className="font-semibold">Próxima: {manutencao.proximo.descricao}</span>
              {manutencao.proximo.horas_restantes !== null && (manutencao.proximo.horas_restantes <= 0 ? ` — vencida há ${fmtHoras(-manutencao.proximo.horas_restantes)}` : ` em ${fmtHoras(manutencao.proximo.horas_restantes)}`)}
              {manutencao.proximo.dias_restantes !== null && (manutencao.proximo.dias_restantes <= 0 ? ` — vencida há ${-manutencao.proximo.dias_restantes} dias` : `${manutencao.proximo.horas_restantes !== null ? " ou" : ""} em ${manutencao.proximo.dias_restantes} dias`)}
            </p>
          )}
          {manutencao.documentosAlerta.map((d) => (
            <p key={d.id}>
              {d.tipo}: {d.situacao === "VENCIDO" ? `vencido há ${-d.dias_restantes} dias — bloqueia reserva` : `vence em ${d.dias_restantes} dias (${fmtData(d.vencimento)})`}
            </p>
          ))}
          {manutencao.semRegistro > 0 && usuario.perfil === "admin" && (
            <p className="text-xs">{manutencao.semRegistro} {manutencao.semRegistro === 1 ? "item" : "itens"} do plano sem última execução informada.</p>
          )}
          <Link href="/manutencao" className="text-sm underline">
            manutenção
          </Link>
        </Alerta>
      )}

      {anotacoesAbertas.length > 0 && (
        <Alerta tom={anotacoesAbertas.some((a) => a.gravidade === "URGENTE") ? "erro" : "info"}>
          <p className="font-semibold">
            {anotacoesAbertas.length === 1 ? "1 anotação aberta" : `${anotacoesAbertas.length} anotações abertas`} para a próxima revisão
            {anotacoesAbertas.some((a) => a.gravidade === "URGENTE") ? " — há item URGENTE" : ""}
          </p>
          <p className="text-sm">{anotacoesAbertas.slice(0, 3).map((a) => a.descricao).join(" · ")}{anotacoesAbertas.length > 3 ? " …" : ""}</p>
          <Link href="/anotacoes" className="text-sm underline">
            ver anotações
          </Link>
        </Alerta>
      )}

      {semVoo.length > 0 && (
        <Alerta tom="atencao">
          <p className="font-semibold">{semVoo.length === 1 ? "Reserva terminou sem voo lançado" : `${semVoo.length} reservas terminaram sem voo lançado`}</p>
          <ul className="mt-1 space-y-2 text-sm">
            {semVoo.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <span>
                  {r.apelido} · {fmtData(r.inicio)}
                  {r.fim !== r.inicio ? ` – ${fmtData(r.fim)}` : ""}
                  {r.destino ? ` → ${r.destino}` : ""}
                </span>
                <Link href={`/voos/novo?data=${r.inicio}&socio=${r.socio_id}${r.destino ? `&destino=${r.destino}` : ""}`} className="rounded bg-laranja px-2 py-1 text-xs font-semibold text-marinho hover:bg-laranja-700 hover:text-areia">
                  Lançar o voo
                </Link>
                <BotaoAcao acao="naoRealizada" id={r.id} rotulo="Não voou" variant="fantasma" confirmar="Marcar esta reserva como não realizada?" />
              </li>
            ))}
          </ul>
        </Alerta>
      )}

      {pedidosParaMim.length > 0 && (
        <Alerta tom="atencao">
          <p className="font-semibold">
            {pedidosParaMim.length === 1 ? "1 pedido de reserva espera a sua resposta" : `${pedidosParaMim.length} pedidos de reserva esperam a sua resposta`}
          </p>
          <ul className="mt-1 space-y-0.5 text-sm">
            {pedidosParaMim.map((x) => (
              <li key={x.id}>
                {x.socio} · {fmtData(x.inicio)}
                {x.fim !== x.inicio ? ` – ${fmtData(x.fim)}` : ""}
                {x.destino ? ` · ${x.destino}` : ""}
                {x.feriado ? " · feriado (precisa do OK de todos)" : ""}
              </li>
            ))}
          </ul>
          <Link href="/agenda" className="text-sm underline">
            responder na agenda
          </Link>
        </Alerta>
      )}

      {contasAlerta.length > 0 && (
        <Alerta tom={contasAlerta.some((c) => c.situacao === "VENCIDA") ? "erro" : "atencao"}>
          <p className="font-semibold">
            {contasAlerta.length === 1 ? "1 conta a pagar" : `${contasAlerta.length} contas a pagar`} —{" "}
            {reais(contasAlerta.reduce((t, c) => t + c.valor, 0))}
          </p>
          <ul className="mt-1 space-y-0.5 text-sm">
            {contasAlerta.slice(0, 4).map((c) => (
              <li key={c.id}>
                {c.descricao} · {reais(c.valor)} · {c.dias < 0 ? `venceu há ${-c.dias} dia(s)` : c.dias === 0 ? "vence hoje" : `vence em ${c.dias} dia(s)`}
              </li>
            ))}
          </ul>
          <Link href="/contas" className="text-sm underline">
            ver contas a pagar
          </Link>
        </Alerta>
      )}

      {reembolsosAConferir.length > 0 && usuario.perfil === "admin" && (
        <Alerta tom="info">
          <p className="font-semibold">
            {reembolsosAConferir.length === 1 ? "1 reembolso do piloto aguarda" : `${reembolsosAConferir.length} reembolsos do piloto aguardam`} a sua conferência.
          </p>
          <Link href="/reembolsos" className="text-sm underline">
            conferir
          </Link>
        </Alerta>
      )}

      {reembolsosPendentes.length > 0 && (
        <Alerta tom="atencao">
          <p className="font-semibold">
            {usuario.perfil === "piloto"
              ? `Você tem ${reais(totalReembolsos)} a receber de reembolso (${reembolsosPendentes.map((r) => r.socio).filter((v, i, a) => a.indexOf(v) === i).join(", ")}).`
              : usuario.perfil === "socio"
                ? `Você deve ${reais(totalReembolsos)} ao piloto (${reembolsosPendentes.length} lançamento${reembolsosPendentes.length === 1 ? "" : "s"}).`
                : `${reais(totalReembolsos)} de reembolso ao piloto pendentes (${reembolsosPendentes.length}).`}
          </p>
          <Link href="/reembolsos" className="text-sm underline">
            reembolsos
          </Link>
        </Alerta>
      )}


      {/* Pendências */}
      {pendentesReais.length > 0 && (
        <Alerta tom="atencao">
          <p className="font-semibold">
            {pendentesReais.length} voo{pendentesReais.length === 1 ? "" : "s"} para conferir
          </p>
          <ul className="mt-1 space-y-0.5 text-sm">
            {pendentesReais.slice(0, 5).map((v) => (
              <li key={v.id}>
                <Link href={`/voos/${v.id}`} className="underline">
                  {fmtData(v.data)} · {v.socio ?? "Sociedade"} · {trecho(v)}
                </Link>{" "}
                <span className="text-marinho-300">
                  {v.horimetro_final === null && v.horimetro_inicial !== null ? "sem pouso" : v.pendente_horimetro ? "horímetro pendente" : "rascunho"}
                </span>
              </li>
            ))}
          </ul>
          {pendentesReais.length > 5 && (
            <Link href="/voos?pendentes=1" className="mt-1 inline-block text-sm underline">
              ver todos
            </Link>
          )}
        </Alerta>
      )}

      {/* Horas por sócio: mês, trimestre e ciclo das revisões */}
      {usuario.perfil !== "piloto" && (
        <Suspense fallback={<AbasHorasVazio />}>
          <AbasHoras
            aeronaveId={aeronave.id}
            socios={socios.map((s) => ({ id: s.id, apelido: s.apelido, cor: s.cor }))}
            mes={mes}
            valores={valores}
            meuSocioId={usuario.socioId ?? null}
            periodo={periodoHoras}
          />
        </Suspense>
      )}

      {/* Financeiro (só quem vê valores) */}
      {valores && caixa && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card>
            <CardHeader className="p-4">
              <p className="text-xs uppercase tracking-wide text-marinho-300">Meu saldo com a sociedade</p>
              <CardTitle className={cn("tabular text-xl", (meuSaldo?.saldo ?? 0) < 0 ? "text-erro" : "text-ok")}>{reais(meuSaldo?.saldo ?? 0)}</CardTitle>
              <Link href="/extratos" className="text-xs text-laranja-700 hover:underline">
                ver extrato
              </Link>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="p-4">
              <p className="text-xs uppercase tracking-wide text-marinho-300">Caixa da sociedade</p>
              <CardTitle className="tabular text-xl">{reais(caixa.saldo)}</CardTitle>
              <Link href="/aportes" className="text-xs text-laranja-700 hover:underline">
                aportes
              </Link>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="p-4">
              <p className="text-xs uppercase tracking-wide text-marinho-300">Fundo de reserva</p>
              <CardTitle className="tabular text-xl">{reais(fundo ?? 0)}</CardTitle>
              <Link href="/fundo" className="text-xs text-laranja-700 hover:underline">
                {aeronave.fundo_reserva_por_hora > 0 ? `${reais(aeronave.fundo_reserva_por_hora)} por hora voada` : "valor por hora a definir"} · ver fundo
              </Link>
            </CardHeader>
          </Card>
        </div>
      )}

      {/* Últimos voos */}
      <div>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-semibold">Últimos voos</h2>
          <Link href="/voos" className="text-sm text-laranja-700 hover:underline">
            todos
          </Link>
        </div>
        <ul className="divide-y divide-marinho-100 rounded-lg border border-marinho-100 dark:divide-marinho-300 dark:border-marinho-300">
          {ultimosVoos.length === 0 && <li className="p-4 text-sm text-marinho-300">Nenhum voo registrado ainda.</li>}
          {ultimosVoos.map((v) => (
            <li key={v.id}>
              <Link href={`/voos/${v.id}`} className="flex items-center justify-between gap-3 p-3 hover:bg-areia-200 dark:hover:bg-marinho-700">
                <div>
                  <p className="text-sm font-semibold">{trecho(v)}</p>
                  <p className="text-xs text-marinho-300">
                    {fmtData(v.data)} · {v.socio ?? "Sociedade"}
                  </p>
                </div>
                <span className="tabular text-sm font-semibold">{fmtHoras(v.horas)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
