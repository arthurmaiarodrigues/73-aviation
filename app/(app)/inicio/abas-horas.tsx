import { horasPorSocio, horasPorSocioNoMes, primeiroVoo } from "@/lib/dados/voos";
import { listarSocios } from "@/lib/dados/cadastros";
import { atalhosDePeriodo } from "@/lib/dados/atalhos-periodo";
import { ciclosRevisao, listarPlano } from "@/lib/dados/manutencao";
import { data as fmtData, hoje, mesPorExtenso, trimestreDe } from "@/lib/formato";
import { HorasPorSocio, type AbaHoras } from "@/components/horas-por-socio";

type Socio = { id: string; apelido: string; cor: string };

/**
 * Abas de horas por sócio (mês, trimestre e o ciclo de cada revisão). Fica
 * num componente à parte porque são várias contas no banco: o Início mostra
 * o resto na hora e estas abas entram logo em seguida.
 */
export async function AbasHoras({
  aeronaveId,
  socios,
  mes,
  valores,
  meuSocioId,
  periodo,
}: {
  aeronaveId: string;
  socios: Socio[];
  mes: string;
  /** piloto não vê custo */
  valores: boolean;
  meuSocioId: string | null;
  /** Aba "Período": datas escolhidas pelo usuário (vêm da URL). */
  periodo: { de: string; ate: string } | null;
}) {
  const trimestre = trimestreDe(hoje());
  const [horasMes, plano, ciclos, desdeQuando, todosSocios, atalhos] = await Promise.all([
    horasPorSocioNoMes(aeronaveId, mes),
    listarPlano(aeronaveId),
    ciclosRevisao(aeronaveId),
    primeiroVoo(aeronaveId),
    listarSocios(),
    atalhosDePeriodo(aeronaveId),
  ]);
  const revisoes = plano.filter((p) => /^REVIS[ÃA]O \d+ ?H$/.test(p.descricao)).sort((a, b) => (a.intervalo_horas ?? 0) - (b.intervalo_horas ?? 0));
  const anteriores = revisoes.map((r) => ciclos.find((c) => c.plano_item_id === r.id)?.anterior ?? null);
  const [horasPeriodo, horasTrimestre, horasTotais, ...resto] = await Promise.all([
    periodo ? horasPorSocio(aeronaveId, periodo.de, periodo.ate) : Promise.resolve([]),
    horasPorSocio(aeronaveId, trimestre.inicio, trimestre.fim),
    horasPorSocio(aeronaveId, "2000-01-01", "2099-12-31"),
    ...revisoes.map((r) => horasPorSocio(aeronaveId, r.ultima_data ?? "2000-01-01", "2099-12-31")),
    ...anteriores.map((c) => (c ? horasPorSocio(aeronaveId, c.inicio, c.fim) : Promise.resolve([]))),
  ]);
  const horasRevisoes = resto.slice(0, revisoes.length);
  const horasAnteriores = resto.slice(revisoes.length);

  // Ex-sócio (o RODRIGO da sociedade anterior, mar–mai/2026) entra só onde tem horas — "Desde o início".
  const exSocios = todosSocios.filter((s) => !socios.some((a) => a.id === s.id));
  const linhas = (h: { socio_id: string; horas: number; custo?: number }[], comCusto: boolean) =>
    [...socios, ...exSocios.filter((s) => (h.find((l) => l.socio_id === s.id)?.horas ?? 0) > 0)].map((s) => {
      const x = h.find((l) => l.socio_id === s.id);
      return { socio_id: s.id, apelido: s.apelido, cor: s.cor, horas: x?.horas ?? 0, custo: comCusto && valores ? (x?.custo ?? 0) : null };
    });

  const abas: AbaHoras[] = [
    { chave: "mes", rotulo: "Mês", subtitulo: mesPorExtenso(mes), meta: null, linhas: linhas(horasMes, true) },
    { chave: "trimestre", rotulo: "Trimestre", subtitulo: trimestre.rotulo, meta: null, linhas: linhas(horasTrimestre, false) },
    {
      chave: "total",
      rotulo: "Desde o início",
      subtitulo: desdeQuando ? `todos os voos lançados, desde ${fmtData(desdeQuando)}` : "todos os voos lançados",
      meta: null,
      linhas: linhas(horasTotais, false),
    },
    {
      chave: "periodo",
      rotulo: "Período",
      subtitulo: periodo ? `voos de ${fmtData(periodo.de)} a ${fmtData(periodo.ate)}` : "escolha as datas e toque em Ver",
      meta: null,
      linhas: linhas(horasPeriodo, false),
      periodo: periodo ?? { de: `${mes.slice(0, 7)}-01`, ate: hoje() },
      atalhos,
    },
    ...revisoes.map((r, i) => ({
      chave: r.id,
      rotulo: r.descricao.replace("REVISÃO", "Revisão").replace(/(\d+) ?H$/, "$1 h"),
      subtitulo: r.ultima_data ? `desde a última revisão, em ${fmtData(r.ultima_data)}` : "desde o início (última execução não informada no plano)",
      meta: r.intervalo_horas,
      linhas: linhas(horasRevisoes[i], false),
      anterior: anteriores[i]
        ? {
            subtitulo: `Última revisão: voos de ${fmtData(anteriores[i]!.inicio)} a ${fmtData(anteriores[i]!.fim)} — é essa divisão que a nota da oficina usa nos itens por uso`,
            linhas: linhas(horasAnteriores[i], false),
          }
        : null,
    })),
  ];

  return <HorasPorSocio abas={abas} meuSocioId={meuSocioId} inicial={periodo ? "periodo" : undefined} />;
}

/** Espaço reservado enquanto as contas rodam — a tela não “pula”. */
export function AbasHorasVazio() {
  return (
    <div className="h-48 animate-pulse rounded-lg border border-marinho-100 bg-areia-200/60 dark:border-marinho-300 dark:bg-marinho-700/40" />
  );
}
