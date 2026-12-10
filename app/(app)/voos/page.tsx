import type { Metadata } from "next";
import Link from "next/link";
import { Camera } from "lucide-react";

import { exigirSessao } from "@/lib/perfil";
import { aeronaveAtiva, listarAerodromos, listarSocios } from "@/lib/dados/cadastros";
import { filtroDeSocios, listarVoos, periodoDoFiltro, sociosDoFiltro, trecho, type FiltroVoos } from "@/lib/dados/voos";
import { atalhosDePeriodo } from "@/lib/dados/atalhos-periodo";
import { horas as fmtHoras, horimetro as fmtHorimetro, litros as fmtLitros, periodoVoo } from "@/lib/formato";
import { NATUREZAS, ROTULO_NATUREZA } from "@/lib/tipos";
import { Alerta } from "@/components/ui/alerta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Filtros } from "@/components/filtros";
import { ExportarVoos } from "./exportar-voos";
import { Cabecalho, Celula, Tabela, TabelaCabecalho, TabelaCorpo, TabelaLinha, TabelaRodape } from "@/components/ui/tabela";

export const metadata: Metadata = { title: "Voos" };

export default async function PaginaVoos({ searchParams }: { searchParams: Promise<Partial<Record<"conta" | "mes" | "de" | "ate" | "natureza" | "aerodromo" | "pendentes" | "apagado", string>> & { socio?: string | string[] }> }) {
  const busca = await searchParams;
  await exigirSessao();
  const aeronave = await aeronaveAtiva();

  // Um ou mais sócios: a URL repete `socio`.
  const filtro: FiltroVoos = {
    ...filtroDeSocios(busca.socio),
    soPorConta: busca.conta === "1",
    ...periodoDoFiltro({ mes: busca.mes, de: busca.de, ate: busca.ate }),
    natureza: busca.natureza || undefined,
    aerodromo: busca.aerodromo?.toUpperCase() || undefined,
    pendentes: busca.pendentes === "1",
    comPartes: true,
  };

  const [voos, socios, aerodromos] = await Promise.all([listarVoos(aeronave.id, filtro), listarSocios(), listarAerodromos()]);

  // Atalhos do período na exportação: os mesmos recortes das horas do Início.
  const atalhos = await atalhosDePeriodo(aeronave.id);

  const totalHoras = voos.reduce((s, v) => s + v.horas, 0);
  // Sócios escolhidos: a coluna "Parte de FULANO" soma o mesmo que o Fechamento.
  const escolhidos = sociosDoFiltro(filtro);
  const marcados = escolhidos.length > 0 ? escolhidos : filtro.socio ? [filtro.socio] : [];
  const somaDaParte = (id: string, lista = voos) => Math.round(lista.reduce((t, v) => t + (v.partes[id] ?? 0), 0) * 10) / 10;
  const dosSocios = socios
    .filter((s) => escolhidos.includes(s.id))
    .map((socio) => ({ socio, parte: somaDaParte(socio.id), porConta: somaDaParte(socio.id, voos.filter((v) => v.socio_id === socio.id && v.divisao.length === 0)) }));
  const comParteNosComuns = filtro.soPorConta ? [] : dosSocios.filter((d) => d.parte !== d.porConta);
  const colunas = 10 + dosSocios.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Voos</h1>
          <p className="text-sm text-marinho-300">
            {aeronave.matricula} · {voos.length} voo{voos.length === 1 ? "" : "s"} · {fmtHoras(totalHoras)}
            {dosSocios.map((d) => (
              <span key={d.socio.id}>
                {" "}
                · <strong className="text-marinho dark:text-areia">parte de {d.socio.apelido}: {fmtHoras(d.parte)}</strong>
              </span>
            ))}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportarVoos
            socios={socios.map((s) => ({ valor: s.id, rotulo: s.apelido }))}
            naturezas={NATUREZAS.map((n) => ({ valor: n, rotulo: ROTULO_NATUREZA[n] }))}
            atalhos={atalhos}
            atual={{ socios: marcados, conta: busca.conta, mes: busca.mes, de: busca.mes ? undefined : busca.de, ate: busca.mes ? undefined : busca.ate, natureza: busca.natureza, aerodromo: busca.aerodromo, pendentes: busca.pendentes }}
          />
        <Button asChild>
          <Link href="/voos/novo">
            <Camera /> Registrar voo
          </Link>
        </Button>
        </div>
      </div>

      {comParteNosComuns.length > 0 ? (
        <Alerta tom="info">
          {comParteNosComuns.map((d) => (
            <p key={d.socio.id}>
              {d.socio.apelido}: {fmtHoras(d.porConta)} nos voos por conta dele + {fmtHoras(Math.round((d.parte - d.porConta) * 10) / 10)} da parte dele nos voos da sociedade, translados, voos de teste e voos divididos = <strong>{fmtHoras(d.parte)}</strong>, o mesmo que o Fechamento conta.
            </p>
          ))}
        </Alerta>
      ) : null}

      {busca.apagado && <Alerta tom="ok">Voo apagado.</Alerta>}

      <Filtros atalhos={atalhos}
        hrefLimpar="/voos"
        campos={[
          {
            nome: "socio",
            rotulo: "Sócios (marque um ou mais)",
            tipo: "varios",
            todos: "Todos os sócios",
            valores: marcados,
            opcoes: [...socios.map((s) => ({ valor: s.id, rotulo: s.apelido })), { valor: "SOCIEDADE", rotulo: "Só os da sociedade", sozinha: true }],
          },
          {
            nome: "conta",
            rotulo: "Voos dos sócios marcados",
            tipo: "select",
            valor: busca.conta,
            opcoes: [{ valor: "1", rotulo: "Só os por conta deles" }],
          },
          { nome: "mes", rotulo: "Mês", tipo: "month", valor: busca.mes },
          { nome: "de", rotulo: "De", tipo: "date", valor: busca.de },
          { nome: "ate", rotulo: "Até", tipo: "date", valor: busca.ate },
          { nome: "natureza", rotulo: "Natureza", tipo: "select", valor: busca.natureza, opcoes: NATUREZAS.map((n) => ({ valor: n, rotulo: ROTULO_NATUREZA[n] })) },
          { nome: "aerodromo", rotulo: "Aeródromo", tipo: "select", valor: busca.aerodromo, opcoes: aerodromos.map((a) => ({ valor: a.icao, rotulo: a.icao })) },
          { nome: "pendentes", rotulo: "Situação", tipo: "select", valor: busca.pendentes, opcoes: [{ valor: "1", rotulo: "Só pendentes" }] },
        ]}
      />

      <Tabela>
        <TabelaCabecalho>
          <tr>
            <Cabecalho>Data</Cabecalho>
            <Cabecalho>Sócio</Cabecalho>
            <Cabecalho>Trecho</Cabecalho>
            <Cabecalho numerico>Horím. inicial</Cabecalho>
            <Cabecalho numerico>Horím. final</Cabecalho>
            <Cabecalho numerico>Horas</Cabecalho>
            {dosSocios.map((d) => (
              <Cabecalho key={d.socio.id} numerico>
                Parte de {d.socio.apelido}
              </Cabecalho>
            ))}
            <Cabecalho numerico>Comb. ini.</Cabecalho>
            <Cabecalho numerico>Comb. fim</Cabecalho>
            <Cabecalho>Natureza</Cabecalho>
            <Cabecalho>Situação</Cabecalho>
          </tr>
        </TabelaCabecalho>
        <TabelaCorpo>
          {voos.length === 0 && (
            <TabelaLinha>
              <Celula colSpan={colunas} className="py-10 text-center text-marinho-300">
                Nenhum voo com esses filtros.
              </Celula>
            </TabelaLinha>
          )}
          {voos.map((v) => {
            const emAberto = v.horimetro_final === null && v.horimetro_inicial !== null;
            return (
              <TabelaLinha key={v.id}>
                <Celula>
                  <Link href={`/voos/${v.id}`} className="font-semibold text-laranja-700 hover:underline">
                    {periodoVoo(v)}
                  </Link>
                </Celula>
                <Celula>
                  {v.divisao.length > 0 ? (
                    <span className="text-marinho-300" title={v.divisaoHoras.map((d) => `${socios.find((s) => s.id === d.socio_id)?.apelido ?? "Sociedade"} ${d.horas} h`).join(" · ")}>
                      dividido
                    </span>
                  ) : (
                    v.socio ?? <span className="text-marinho-300">Sociedade</span>
                  )}
                </Celula>
                <Celula className="whitespace-nowrap">{trecho(v)}</Celula>
                <Celula numerico>{fmtHorimetro(v.horimetro_inicial)}</Celula>
                <Celula numerico>{fmtHorimetro(v.horimetro_final)}</Celula>
                <Celula numerico className="font-semibold">{fmtHoras(v.horas)}</Celula>
                {dosSocios.map((d) => (
                  <Celula key={d.socio.id} numerico className="font-semibold text-laranja-700">
                    {fmtHoras(v.partes[d.socio.id] ?? 0)}
                  </Celula>
                ))}
                <Celula numerico>{fmtLitros(v.combustivel_inicial_l)}</Celula>
                <Celula numerico>{fmtLitros(v.combustivel_final_l)}</Celula>
                <Celula className="whitespace-nowrap text-marinho-300">{ROTULO_NATUREZA[v.natureza]}</Celula>
                <Celula className="whitespace-nowrap">
                  {emAberto ? <Badge variant="atencao">em voo</Badge> : v.pendente_horimetro ? <Badge variant="erro">horímetro pendente</Badge> : v.status === "CONFIRMADO" ? <Badge variant="ok">ok</Badge> : <Badge variant="info">rascunho</Badge>}
                </Celula>
              </TabelaLinha>
            );
          })}
        </TabelaCorpo>
        {voos.length > 0 && (
          <TabelaRodape>
            <tr>
              <Celula colSpan={5}>Total</Celula>
              <Celula numerico>{fmtHoras(totalHoras)}</Celula>
              {dosSocios.map((d) => (
                <Celula key={d.socio.id} numerico className="text-laranja-700">
                  {fmtHoras(d.parte)}
                </Celula>
              ))}
              <Celula colSpan={4} />
            </tr>
          </TabelaRodape>
        )}
      </Tabela>
    </div>
  );
}
