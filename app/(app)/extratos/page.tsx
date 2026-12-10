import type { Metadata } from "next";
import { atalhosDePeriodo } from "@/lib/dados/atalhos-periodo";
import { Exportar } from "@/components/exportar";
import Link from "next/link";

import { exigirValores } from "@/lib/perfil";
import { aeronaveAtiva, listarSocios } from "@/lib/dados/cadastros";
import { combustivelPorSocio, extratoDoSocio, saldosDosSocios, type CombustivelSocioMes, type LinhaExtrato } from "@/lib/dados/financeiro";
import { data as fmtData, litros as fmtLitros, mesPorExtenso, reais } from "@/lib/formato";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Cabecalho, Celula, Tabela, TabelaCabecalho, TabelaCorpo, TabelaLinha, TabelaRodape } from "@/components/ui/tabela";
import { Filtros } from "@/components/filtros";
import { marcadosDaUrl } from "@/lib/marcados";
import { camposPeriodo, consultaPeriodo, lerPeriodo, noPeriodo, rotuloPeriodo, type Periodo } from "@/lib/periodo";

export const metadata: Metadata = { title: "Extratos" };

const ROTULO_TIPO: Record<string, string> = {
  APORTE: "Aporte",
  PAGOU: "Pagou do bolso",
  RATEIO: "Sua parte",
  FUNDO: "Fundo de reserva",
  COMBUSTÍVEL: "Combustível",
};

export default async function PaginaExtratos({ searchParams }: { searchParams: Promise<{ socio?: string | string[]; de?: string; ate?: string }> }) {
  const busca = await searchParams;
  const periodo = lerPeriodo(busca);
  const usuario = await exigirValores();
  const aeronave = await aeronaveAtiva();
  const atalhos = await atalhosDePeriodo(aeronave.id);
  const [socios, saldos] = await Promise.all([listarSocios(), saldosDosSocios()]);

  // Um ou mais sócios (?socio=A&socio=B) ou TODOS; sem nada marcado, o extrato de quem está logado.
  const marcados = marcadosDaUrl(busca.socio);
  const todos = marcados.includes("TODOS");
  const daUrl = todos ? socios : socios.filter((s) => marcados.includes(s.id));
  const escolhidos = daUrl.length > 0 ? daUrl : [socios.find((s) => s.id === usuario.socioId) ?? socios[0]].filter(Boolean);
  const [lidos, combustivel] = await Promise.all([Promise.all(escolhidos.map(async (socio) => ({ socio, completo: await extratoDoSocio(socio.id) }))), combustivelPorSocio()]);
  // Em "todos", ex-sócio sem nenhum lançamento não aparece (como na exportação).
  const blocos = lidos.filter((b) => !todos || b.completo.length > 0).map((b) => ({ socio: b.socio, ...recortar(b.completo, periodo), combustivel: combustivel.filter((c) => c.socio_id === b.socio.id && mesDentro(c.mes, periodo)) }));
  const opcoes = socios.map((s) => ({ valor: s.id, rotulo: s.apelido }));
  const soma = (k: "anterior" | "creditos" | "debitos") => blocos.reduce((v, b) => v + b[k], 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Extratos</h1>
        <p className="mt-1 text-sm text-marinho-300">
          Créditos (aportes, o que pagou do bolso) − débitos (sua parte nos rateios, fundo de reserva). Saldo positivo: a sociedade deve a você. O
          combustível entra na compra do tanque, dividida pelos litros que cada um retirou.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        {saldos.map((s) => (
          <Link
            key={s.socio_id}
            href={`/extratos?${consultaPeriodo(periodo, { socio: s.socio_id })}`}
            className={cn(
              "rounded-lg border p-4 transition-colors hover:border-laranja",
              escolhidos.some((e) => e.id === s.socio_id) ? "border-laranja bg-laranja-100/40 dark:bg-marinho-700" : "border-marinho-100 bg-areia-200 dark:border-marinho-300 dark:bg-marinho-700",
            )}
          >
            <div className="flex items-center gap-2">
              <span className="size-3 rounded-full" style={{ background: s.cor }} />
              <span className="text-sm font-semibold">{s.apelido}</span>
            </div>
            <p className={cn("mt-1 whitespace-nowrap text-xl font-semibold tabular", s.saldo < 0 ? "text-erro" : "text-ok")}>{reais(s.saldo)}</p>
            <p className="text-xs text-marinho-300 tabular">
              +{reais(s.creditos)} · −{reais(s.debitos)}
            </p>
          </Link>
        ))}
      </div>

      {escolhidos.length > 0 && (
        <>
          <Filtros atalhos={atalhos}
            hrefLimpar="/extratos"
            campos={[
              { nome: "socio", rotulo: "Sócios (marque um ou mais)", tipo: "varios", todos: "Todos os sócios", valorTodos: "TODOS", valores: todos ? [] : escolhidos.map((s) => s.id), opcoes },
              ...camposPeriodo(periodo),
            ]}
          />
          <div className="-mt-3 flex justify-end">
            <Exportar
              rota="/extratos/exportar"
              titulo="Exportar o extrato"
              descricao="Saldo antes do período, os lançamentos com o saldo correndo e o saldo no fim. Mais de um sócio: um resumo e uma página por sócio."
              periodo={{ modo: "intervalo", atalhos, de: periodo.de ?? undefined, ate: periodo.ate ?? undefined }}
              campos={[
                { nome: "socio", rotulo: "Sócios (marque um ou mais)", tipo: "varios", todos: "Todos os sócios", valores: todos ? [] : escolhidos.map((s) => s.id), opcoes },
              ]}
            />
          </div>
          {blocos.length > 1 && (
            <Tabela>
              <TabelaCabecalho>
                <tr>
                  <Cabecalho>Sócio</Cabecalho>
                  {periodo.de && <Cabecalho numerico>Saldo antes</Cabecalho>}
                  <Cabecalho numerico>Créditos</Cabecalho>
                  <Cabecalho numerico>Débitos</Cabecalho>
                  <Cabecalho numerico>Saldo no fim</Cabecalho>
                </tr>
              </TabelaCabecalho>
              <TabelaCorpo>
                {blocos.map((b) => (
                  <TabelaLinha key={b.socio.id}>
                    <Celula className="font-semibold">{b.socio.apelido}</Celula>
                    {periodo.de && <Celula numerico>{reais(b.anterior)}</Celula>}
                    <Celula numerico className="text-ok">{reais(b.creditos)}</Celula>
                    <Celula numerico className="text-erro">{reais(b.debitos)}</Celula>
                    <Celula numerico className={cn("font-semibold", corDoSaldo(b.anterior + b.creditos - b.debitos))}>{reais(b.anterior + b.creditos - b.debitos)}</Celula>
                  </TabelaLinha>
                ))}
              </TabelaCorpo>
              <TabelaRodape>
                <tr>
                  <Celula>Total</Celula>
                  {periodo.de && <Celula numerico>{reais(soma("anterior"))}</Celula>}
                  <Celula numerico>{reais(soma("creditos"))}</Celula>
                  <Celula numerico>{reais(soma("debitos"))}</Celula>
                  <Celula numerico>{reais(soma("anterior") + soma("creditos") - soma("debitos"))}</Celula>
                </tr>
              </TabelaRodape>
            </Tabela>
          )}
          {blocos.map((b) => (
            <section key={b.socio.id} className="space-y-4">
              {blocos.length > 1 && <h2 className="border-b border-marinho-100 pb-1 text-xl font-semibold dark:border-marinho-300">{b.socio.apelido}</h2>}
              <ExtratoDeUmSocio {...b} apelido={b.socio.apelido} periodo={periodo} consumoMedio={aeronave.consumo_medio_lh} />
            </section>
          ))}
        </>
      )}
    </div>
  );
}

const corDoSaldo = (v: number) => (v < -0.004 ? "text-erro" : "text-ok");

const mesDentro = (mes: string, p: Periodo) => (!p.de || mes.slice(0, 7) >= p.de.slice(0, 7)) && (!p.ate || mes.slice(0, 7) <= p.ate.slice(0, 7));

/** Com período: as linhas dentro dele, o saldo que vinha de antes e os totais. */
function recortar(completo: LinhaExtrato[], periodo: Periodo) {
  const extrato = completo.filter((l) => noPeriodo(l.data, periodo));
  return {
    extrato,
    anterior: periodo.de ? completo.filter((l) => l.data < periodo.de!).reduce((s, l) => s + (l.credito ?? 0) - (l.debito ?? 0), 0) : 0,
    creditos: extrato.reduce((s, l) => s + (l.credito ?? 0), 0),
    debitos: extrato.reduce((s, l) => s + (l.debito ?? 0), 0),
  };
}

type PropsExtrato = ReturnType<typeof recortar> & { apelido: string; combustivel: CombustivelSocioMes[]; periodo: Periodo; consumoMedio: number | null };

function ExtratoDeUmSocio({ apelido, extrato, anterior, creditos, debitos, combustivel, periodo, consumoMedio }: PropsExtrato) {
  const rotulo = rotuloPeriodo(periodo);
  return (
    <>
      {rotulo && (
        <div className="grid gap-3 sm:grid-cols-4">
          {[
            { t: "Saldo antes do período", v: anterior, cor: true },
            { t: "Créditos no período", v: creditos, cor: false },
            { t: "Débitos no período", v: -debitos, cor: false },
            { t: `Saldo ${periodo.ate ? `em ${fmtData(periodo.ate)}` : "no fim do período"}`, v: anterior + creditos - debitos, cor: true },
          ].map((c) => (
            <div key={c.t} className="rounded-lg border border-marinho-100 p-3 dark:border-marinho-300">
              <p className="text-xs uppercase tracking-wide text-marinho-300">{c.t}</p>
              <p className={cn("text-lg font-semibold tabular", c.cor && (c.v < 0 ? "text-erro" : "text-ok"))}>{reais(c.v)}</p>
            </div>
          ))}
        </div>
      )}
      {combustivel.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Combustível de {apelido}</CardTitle>
          </CardHeader>
          <CardContent>
            <Tabela>
              <TabelaCabecalho>
                <tr>
                  <Cabecalho>Mês</Cabecalho>
                  <Cabecalho numerico>Abasteceu</Cabecalho>
                  <Cabecalho numerico>Usou</Cabecalho>
                  <Cabecalho numerico>Saldo</Cabecalho>
                </tr>
              </TabelaCabecalho>
              <TabelaCorpo>
                {combustivel.map((c) => (
                  <TabelaLinha key={c.mes}>
                    <Celula>{mesPorExtenso(c.mes)}</Celula>
                    <Celula numerico>{fmtLitros(c.litros_abastecidos)}</Celula>
                    <Celula numerico>
                      {fmtLitros(c.litros_consumidos)}
                      {c.tem_estimativa && (
                        <Badge variant="atencao" className="ml-2">
                          parte estimada
                        </Badge>
                      )}
                    </Celula>
                    <Celula numerico className={cn("font-semibold", c.saldo_litros < 0 ? "text-erro" : "text-ok")}>
                      {fmtLitros(c.saldo_litros)}
                    </Celula>
                  </TabelaLinha>
                ))}
              </TabelaCorpo>
            </Tabela>
            <p className="mt-2 text-xs text-marinho-300">
              Controle de litros, sem valor no extrato: o combustível é pago na compra do tanque, dividida pelos litros que cada sócio retirou desde a compra
              anterior. Consumo sem leitura de tanque é estimado por {consumoMedio ?? "—"} L/h.
            </p>
          </CardContent>
        </Card>
      )}

      <Tabela>
        <TabelaCabecalho>
          <tr>
            <Cabecalho>Data</Cabecalho>
            <Cabecalho>Tipo</Cabecalho>
            <Cabecalho>Descrição</Cabecalho>
            <Cabecalho numerico>Crédito</Cabecalho>
            <Cabecalho numerico>Débito</Cabecalho>
          </tr>
        </TabelaCabecalho>
        <TabelaCorpo>
          {extrato.length === 0 && (
            <TabelaLinha>
              <Celula colSpan={5} className="py-10 text-center text-marinho-300">
                Nenhum lançamento para {apelido}{rotulo ? ` ${rotulo}` : ""}.
              </Celula>
            </TabelaLinha>
          )}
          {extrato.map((l, i) => (
            <TabelaLinha key={`${l.origem}-${l.origem_id ?? i}-${l.tipo}`}>
              <Celula className="whitespace-nowrap">{fmtData(l.data)}</Celula>
              <Celula className="whitespace-nowrap text-marinho-300">{ROTULO_TIPO[l.tipo] ?? l.tipo}</Celula>
              <Celula>
                {l.origem === "despesas" && l.origem_id ? (
                  <Link href={`/despesas/${l.origem_id}`} className="hover:underline">
                    {l.descricao}
                  </Link>
                ) : (
                  l.descricao
                )}
              </Celula>
              <Celula numerico className="text-ok">{l.credito ? reais(l.credito) : ""}</Celula>
              <Celula numerico className="text-erro">{l.debito ? reais(l.debito) : ""}</Celula>
            </TabelaLinha>
          ))}
        </TabelaCorpo>
        {rotulo && extrato.length > 0 && (
          <TabelaRodape>
            <tr>
              <Celula colSpan={3}>Total {rotulo}</Celula>
              <Celula numerico className="text-ok">{reais(creditos)}</Celula>
              <Celula numerico className="text-erro">{reais(debitos)}</Celula>
            </tr>
          </TabelaRodape>
        )}
      </Tabela>
    </>
  );
}
