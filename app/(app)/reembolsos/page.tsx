import type { Metadata } from "next";
import { atalhosDePeriodo } from "@/lib/dados/atalhos-periodo";
import { Exportar } from "@/components/exportar";
import Link from "next/link";
import { Printer } from "lucide-react";

import { exigirSessao } from "@/lib/perfil";
import { aeronaveAtiva, listarCategorias, listarSocios } from "@/lib/dados/cadastros";
import { urlsDosComprovantes } from "@/lib/dados/financeiro";
import { devidoPorSocio, listarReembolsos } from "@/lib/dados/reembolsos";
import { listarVoos } from "@/lib/dados/voos";
import { hoje, reais } from "@/lib/formato";
import { marcadosDaUrl } from "@/lib/marcados";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Filtros } from "@/components/filtros";
import { FormularioReembolso } from "./formulario-reembolso";
import { TabelaReembolsos } from "./tabela-reembolsos";
import { DevidoPorSocio } from "./por-socio";

export const metadata: Metadata = { title: "Reembolsos" };

/**
 * Piloto: lança o que pagou do bolso e acompanha. Sócio: vê o que deve ao
 * piloto e marca quando pagar. Admin: vê tudo.
 */
export default async function PaginaReembolsos({ searchParams }: { searchParams: Promise<Partial<Record<"q" | "de" | "ate" | "situacao" | "categoria", string>> & { socio?: string | string[] }> }) {
  const sp = await searchParams;
  const usuario = await exigirSessao();
  const aeronave = await aeronaveAtiva();
  const atalhos = await atalhosDePeriodo(aeronave.id);
  const piloto = usuario.perfil === "piloto";
  const recorte = usuario.perfil === "socio" && usuario.socioId ? { socioId: usuario.socioId, confirmados: true } : {};
  const marcados = marcadosDaUrl(sp.socio);
  const simples = { q: sp.q, de: sp.de, ate: sp.ate, situacao: sp.situacao, categoria: sp.categoria };
  const filtro = { ...simples, socios: marcados };
  const filtrando = marcados.length > 0 || Object.values(simples).some(Boolean);
  const consulta = new URLSearchParams([...Object.entries(simples).filter((e): e is [string, string] => Boolean(e[1])), ...marcados.map((m) => ["socio", m])]);
  const [reembolsos, filtrados, socios, categorias, voos] = await Promise.all([
    listarReembolsos(aeronave.id, recorte),
    // a tabela obedece aos filtros; os cards de cima continuam com tudo
    filtrando ? listarReembolsos(aeronave.id, { ...recorte, ...filtro }) : Promise.resolve(null),
    listarSocios({ somenteAtivos: true }),
    listarCategorias(),
    // só o piloto lança: voos divididos recentes, para "os sócios do voo de tal dia"
    usuario.perfil === "piloto" ? listarVoos(aeronave.id, {}, 40) : Promise.resolve([]),
  ]);
  const lista = filtrados ?? reembolsos;
  const porConta = [...socios.map((s) => ({ valor: s.id, rotulo: `Só ${s.apelido}` })), { valor: "TODOS", rotulo: "Divididos entre os sócios" }];
  const urls = await urlsDosComprovantes(lista.map((r) => r.comprovante_path));
  // comprovante do PIX de cada sócio (o mais recente)
  const pagamentos = confirmadosDe(reembolsos);
  const urlsPix = await urlsDosComprovantes(socios.map((s) => pagamentos.find((c) => c.socio_id === s.id && c.caminho)?.caminho ?? null));
  const pendentes = reembolsos.filter((r) => !r.reembolsado_em && r.status !== "PENDENTE");
  // o sócio vê a parte dele nos reembolsos de todos; piloto e admin veem o total
  const parte = (r: { socio_id: string | null; valor: number; partes: { socio_id: string; valor: number }[] }) =>
    usuario.perfil === "socio" && r.socio_id === null
      ? (r.partes.find((p) => p.socio_id === usuario.socioId)?.valor ?? 0)
      : r.valor;
  const totalPendente = pendentes.reduce((s, r) => s + parte(r), 0);

  // Quanto cada sócio ainda deve ao piloto (e o que já pagou).
  const confirmados = reembolsos.filter((r) => r.status !== "PENDENTE");
  const devido = devidoPorSocio(confirmados);
  const pagoDe = (id: string) =>
    confirmados.reduce((t, r) => t + (r.pagos.includes(id) ? (r.partes.find((x) => x.socio_id === id)?.valor ?? 0) : 0), 0);
  const porSocio = socios
    .map((s, i) => ({
      socio_id: s.id,
      apelido: s.apelido,
      devido: devido.find((d) => d.socio_id === s.id)?.valor ?? 0,
      itens: devido.find((d) => d.socio_id === s.id)?.itens ?? 0,
      pago: Math.round(pagoDe(s.id) * 100) / 100,
      comprovante: urlsPix[i] ?? null,
    }))
    .filter((l) => l.devido > 0 || l.pago > 0);
  const pix = confirmados.find((r) => r.pix)?.pix ?? null;
  const nomePiloto = confirmados[0]?.piloto ?? "";

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Reembolsos ao piloto</h1>
        <p className="mt-1 text-sm text-marinho-300">
          {piloto
            ? "Pagou taxa de pouso, hangar, algo do avião? Lance aqui: por conta do sócio de quem era o voo, ou de todos os sócios quando for gasto da sociedade."
            : "O que o piloto pagou do bolso por conta de cada sócio. Quem deve paga direto ao piloto e marca aqui."}
        </p>
      </div>

      <Card className={pendentes.length > 0 ? "border-atencao" : undefined}>
        <CardHeader className="p-5">
          <p className="text-xs uppercase tracking-wide text-marinho-300">{piloto ? "A receber" : usuario.perfil === "socio" ? "Você deve ao piloto" : "Pendente de reembolso"}</p>
          <CardTitle className="tabular text-2xl">{reais(totalPendente)}</CardTitle>
          <p className="text-xs text-marinho-300">{pendentes.length === 0 ? "nada pendente" : `${pendentes.length} lançamento${pendentes.length === 1 ? "" : "s"}`}</p>
        </CardHeader>
      </Card>

      {piloto && usuario.pilotoId && (
        <FormularioReembolso
          socios={socios.map((s) => ({ id: s.id, apelido: s.apelido }))}
          categorias={categorias.map((c) => ({ id: c.id, nome: c.nome }))}
          hoje={hoje()}
          cidadeInicial={reembolsos[0]?.cidade ?? null}
          voosDivididos={voos
            .filter((v) => v.divisao.length > 0)
            .map((v) => ({
              id: v.id,
              rotulo: `${v.data.slice(8, 10)}/${v.data.slice(5, 7)} ${v.origem ?? "?"} → ${v.destino ?? "?"} · ${v.divisaoHoras
                .map((d) => socios.find((s) => s.id === d.socio_id)?.apelido ?? "SOCIEDADE")
                .join(" + ")}`,
            }))}
        />
      )}
      {piloto && !usuario.pilotoId && <p className="text-sm text-atencao">Seu login ainda não está ligado a um piloto do cadastro — peça ao administrador.</p>}

      {porSocio.length > 0 && (
        <DevidoPorSocio
          linhas={porSocio}
          pix={pix}
          piloto={nomePiloto}
          podeMarcar={usuario.perfil === "admin" || piloto}
          meuSocioId={usuario.socioId ?? null}
          souPiloto={piloto}
        />
      )}

      <div className="-mb-4 flex justify-end">
        <Exportar
          rota="/reembolsos/exportar"
          titulo="Exportar os reembolsos"
          descricao="Cada gasto com a parte de cada sócio e quem ainda falta pagar, e quanto cada sócio deve ao piloto."
          periodo={{ modo: "intervalo", atalhos, de: sp.de, ate: sp.ate }}
          campos={[
            { nome: "q", rotulo: "Buscar", tipo: "text", dica: "almoço, uber, cidade…", valor: sp.q },
            { nome: "socio", rotulo: "Por conta de (marque um ou mais)", tipo: "varios", todos: "Tudo", valores: marcados, opcoes: porConta },
            { nome: "situacao", rotulo: "Situação", tipo: "select", todos: "Todas", valor: sp.situacao, opcoes: [{ valor: "A_PAGAR", rotulo: "A pagar" }, { valor: "PAGO", rotulo: "Pago" }] },
            { nome: "categoria", rotulo: "Categoria", tipo: "select", todos: "Todas", valor: sp.categoria, opcoes: categorias.map((c) => ({ valor: String(c.id), rotulo: c.nome })) },
          ]}
        />
      </div>
      <Filtros atalhos={atalhos}
        hrefLimpar="/reembolsos"
        campos={[
          { nome: "socio", rotulo: "Por conta de (marque um ou mais)", tipo: "varios", todos: "Tudo", valores: marcados, opcoes: porConta },
          { nome: "q", rotulo: "Buscar", tipo: "text", valor: sp.q, dica: "almoço, uber, cidade…" },
          { nome: "de", rotulo: "De", tipo: "date", valor: sp.de },
          { nome: "ate", rotulo: "Até", tipo: "date", valor: sp.ate },
          {
            nome: "situacao",
            rotulo: "Situação",
            tipo: "select",
            valor: sp.situacao,
            opcoes: [{ valor: "A_PAGAR", rotulo: "A pagar" }, { valor: "PAGO", rotulo: "Pago" }],
          },
          { nome: "categoria", rotulo: "Categoria", tipo: "select", valor: sp.categoria, opcoes: categorias.map((c) => ({ valor: String(c.id), rotulo: c.nome })) },
        ]}
      />
      {filtrando && (
        <p className="-mt-4 text-sm text-marinho-300">
          {lista.length === 0 ? "Nada encontrado com esses filtros." : `${lista.length} lançamento${lista.length === 1 ? "" : "s"} · ${reais(lista.reduce((s, r) => s + r.valor, 0))}`}
          {lista.length > 0 && (
            <>
              {" · "}
              <Link
                href={`/reembolsos/imprimir?${consulta.toString()}`}
                target="_blank"
                className="inline-flex items-center gap-1 font-semibold text-laranja-700"
              >
                <Printer className="size-4" /> relatório / PDF deste filtro
              </Link>
            </>
          )}
        </p>
      )}

      <TabelaReembolsos
        itens={lista.map((r, i) => ({
          id: r.id,
          data: r.data,
          descricao: r.descricao.replace(/^REEMBOLSO PILOTO: /, ""),
          categoria: r.categoria,
          cidade: r.cidade,
          observacao: r.observacao,
          valor: r.valor,
          socio_id: r.socio_id,
          socio: r.socio,
          piloto: r.piloto,
          piloto_id: r.piloto_id,
          criterio: r.criterio,
          peloVoo: r.peloVoo,
          status: r.status,
          reembolsado_em: r.reembolsado_em,
          partes: r.partes,
          pagos: r.pagos.length,
          nota: urls[i] ?? null,
        }))}
        perfil={usuario.perfil}
        socioId={usuario.socioId ?? null}
        pilotoId={usuario.pilotoId ?? null}
        socios={socios.map((s) => ({ id: s.id, apelido: s.apelido }))}
      />
    </div>
  );
}

/** Pagamentos com comprovante, do mais novo para o mais antigo. */
function confirmadosDe(reembolsos: { comprovantesPagos: { socio_id: string; caminho: string | null }[]; data: string }[]) {
  return [...reembolsos]
    .sort((a, b) => (a.data < b.data ? 1 : -1))
    .flatMap((r) => r.comprovantesPagos);
}
