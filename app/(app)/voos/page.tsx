import type { Metadata } from "next";
import Link from "next/link";
import { Camera } from "lucide-react";

import { exigirSessao } from "@/lib/perfil";
import { aeronaveAtiva, listarAerodromos, listarSocios } from "@/lib/dados/cadastros";
import { listarVoos, periodoDoFiltro, trecho, type FiltroVoos } from "@/lib/dados/voos";
import { listarPlano } from "@/lib/dados/manutencao";
import { data as fmtData, hoje, horas as fmtHoras, horimetro as fmtHorimetro, litros as fmtLitros, periodoVoo, trimestreDe } from "@/lib/formato";
import { NATUREZAS, ROTULO_NATUREZA } from "@/lib/tipos";
import { Alerta } from "@/components/ui/alerta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Filtros } from "@/components/filtros";
import { ExportarVoos } from "./exportar-voos";
import { Cabecalho, Celula, Tabela, TabelaCabecalho, TabelaCorpo, TabelaLinha, TabelaRodape } from "@/components/ui/tabela";

export const metadata: Metadata = { title: "Voos" };

export default async function PaginaVoos({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const busca = await searchParams;
  await exigirSessao();
  const aeronave = await aeronaveAtiva();

  const filtro: FiltroVoos = {
    socio: busca.socio || undefined,
    soPorConta: busca.conta === "1",
    ...periodoDoFiltro({ mes: busca.mes, de: busca.de, ate: busca.ate }),
    natureza: busca.natureza || undefined,
    aerodromo: busca.aerodromo?.toUpperCase() || undefined,
    pendentes: busca.pendentes === "1",
    comPartes: true,
  };

  const [voos, socios, aerodromos, plano] = await Promise.all([listarVoos(aeronave.id, filtro), listarSocios(), listarAerodromos(), listarPlano(aeronave.id).catch(() => [])]);

  // Atalhos do período na exportação: os mesmos recortes das horas do Início.
  const tri = trimestreDe(hoje());
  const atalhos = [
    { rotulo: "Trimestre", de: tri.inicio, ate: tri.fim },
    ...plano
      .filter((p) => /^REVIS[ÃA]O \d+ ?H$/.test(p.descricao) && p.ultima_data)
      .sort((a, b) => (a.intervalo_horas ?? 0) - (b.intervalo_horas ?? 0))
      .map((p) => ({ rotulo: `${p.descricao.replace("REVISÃO", "Revisão").replace(/(\d+) ?H$/, "$1 h")} (desde ${fmtData(p.ultima_data!)})`, de: p.ultima_data!, ate: hoje() })),
  ];

  const totalHoras = voos.reduce((s, v) => s + v.horas, 0);
  // Um sócio escolhido: a coluna "Parte de FULANO" soma o mesmo que o Fechamento.
  const doSocio = filtro.socio && filtro.socio !== "SOCIEDADE" ? (socios.find((s) => s.id === filtro.socio) ?? null) : null;
  const totalParte = doSocio ? Math.round(voos.reduce((s, v) => s + (v.partes[doSocio.id] ?? 0), 0) * 10) / 10 : 0;
  const porConta = doSocio ? Math.round(voos.filter((v) => v.socio_id === doSocio.id && v.divisao.length === 0).reduce((s, v) => s + (v.partes[doSocio.id] ?? 0), 0) * 10) / 10 : 0;
  const colunas = doSocio ? 11 : 10;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Voos</h1>
          <p className="text-sm text-marinho-300">
            {aeronave.matricula} · {voos.length} voo{voos.length === 1 ? "" : "s"} · {fmtHoras(totalHoras)}
            {doSocio ? (
              <>
                {" "}
                · <strong className="text-marinho dark:text-areia">parte de {doSocio.apelido}: {fmtHoras(totalParte)}</strong>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportarVoos
            socios={socios.map((s) => ({ valor: s.id, rotulo: s.apelido }))}
            naturezas={NATUREZAS.map((n) => ({ valor: n, rotulo: ROTULO_NATUREZA[n] }))}
            atalhos={atalhos}
            atual={{ socio: busca.socio, conta: busca.conta, mes: busca.mes, de: busca.mes ? undefined : busca.de, ate: busca.mes ? undefined : busca.ate, natureza: busca.natureza, aerodromo: busca.aerodromo, pendentes: busca.pendentes }}
          />
        <Button asChild>
          <Link href="/voos/novo">
            <Camera /> Registrar voo
          </Link>
        </Button>
        </div>
      </div>

      {doSocio && !filtro.soPorConta && totalParte !== porConta ? (
        <Alerta tom="info">
          {doSocio.apelido}: {fmtHoras(porConta)} nos voos por conta dele + {fmtHoras(Math.round((totalParte - porConta) * 10) / 10)} da parte dele nos voos da sociedade, translados, voos de teste e voos divididos = <strong>{fmtHoras(totalParte)}</strong>, o mesmo que o Fechamento conta.
        </Alerta>
      ) : null}

      {busca.apagado && <Alerta tom="ok">Voo apagado.</Alerta>}

      <Filtros
        hrefLimpar="/voos"
        campos={[
          {
            nome: "socio",
            rotulo: "Sócio",
            tipo: "select",
            valor: busca.socio,
            opcoes: [{ valor: "SOCIEDADE", rotulo: "Sociedade" }, ...socios.map((s) => ({ valor: s.id, rotulo: s.apelido }))],
          },
          {
            nome: "conta",
            rotulo: "Voos do sócio",
            tipo: "select",
            valor: busca.conta,
            opcoes: [{ valor: "1", rotulo: "Só os por conta dele" }],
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
            {doSocio ? <Cabecalho numerico>Parte de {doSocio.apelido}</Cabecalho> : null}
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
                {doSocio ? <Celula numerico className="font-semibold text-laranja-700">{fmtHoras(v.partes[doSocio.id] ?? 0)}</Celula> : null}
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
              {doSocio ? <Celula numerico className="text-laranja-700">{fmtHoras(totalParte)}</Celula> : null}
              <Celula colSpan={4} />
            </tr>
          </TabelaRodape>
        )}
      </Tabela>
    </div>
  );
}
