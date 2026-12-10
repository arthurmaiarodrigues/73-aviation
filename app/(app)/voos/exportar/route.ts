import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { aeronaveAtiva, listarSocios } from "@/lib/dados/cadastros";
import { listarVoos, periodoDoFiltro, type FiltroVoos } from "@/lib/dados/voos";
import { estadiasDoAviao } from "@/lib/dados/dias-com-aviao";
import { AGRUPAMENTOS, planilhaDosVoos, type Agrupar } from "@/lib/dados/voos-exportar";
import { responderPlanilha } from "@/lib/dados/responder-planilha";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Exportar os voos com os filtros da tela (um ou mais sócios — `socio` repetido —, mês ou De/Até, natureza,
 * aeródromo, pendentes). Sem nada, Excel; com `formato=pdf`, o mesmo em PDF.
 * Lido com a sessão de quem pediu: a RLS decide o que ele enxerga.
 */
export async function GET(request: Request) {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return new NextResponse("Sem sessão.", { status: 401 });

  const url = new URL(request.url);
  const p = (k: string) => url.searchParams.get(k) || undefined;
  const marcados = [...new Set(url.searchParams.getAll("socio").filter(Boolean))];
  const filtro: FiltroVoos = {
    socio: marcados.length === 1 ? marcados[0] : undefined,
    socios: marcados.length > 1 ? marcados.filter((s) => s !== "SOCIEDADE") : undefined,
    soPorConta: p("conta") === "1",
    ...periodoDoFiltro({ mes: p("mes"), de: p("de"), ate: p("ate") }),
    natureza: p("natureza"),
    aerodromo: p("aerodromo")?.toUpperCase(),
    pendentes: p("pendentes") === "1",
    comPartes: true,
  };

  // Agrupar por sócio, por mês ou pelos dois (vazio = lista corrida).
  const pedido = (p("agrupar") ?? "") as Agrupar;
  const agrupar: Agrupar = AGRUPAMENTOS.includes(pedido) ? pedido : "";

  try {
    const aeronave = await aeronaveAtiva();
    // Os dias com o avião saem de TODOS os voos (a troca de mãos fora da base some num filtro) e são cortados pelo período.
    const [voos, todos, socios] = await Promise.all([listarVoos(aeronave.id, filtro, 5000), listarVoos(aeronave.id, {}, 5000), listarSocios()]);
    const estadias = estadiasDoAviao(todos, aeronave.base_icao);
    const { wb, nome, subtitulos } = planilhaDosVoos(voos, socios, filtro, url.searchParams.get("formato") === "pdf", agrupar, estadias);
    return await responderPlanilha(request, wb, nome, subtitulos);
  } catch (e) {
    return new NextResponse(e instanceof Error ? e.message : "Não deu para gerar o arquivo.", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
}
