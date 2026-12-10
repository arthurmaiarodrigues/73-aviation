import "server-only";

import { criarClienteServidor } from "@/lib/supabase/server";
import { emPaginas } from "@/lib/dados/paginar";
import type { NaturezaVoo } from "@/lib/tipos";

export type VooLinha = {
  id: string;
  data: string;
  /** Ida e volta num voo só: o dia da volta (nulo = mesmo dia). */
  data_volta: string | null;
  socio_id: string | null;
  socio: string | null;
  /** Voo repartido: peso de cada um como gravado (socio_id null = parte da sociedade). É proporção (v49). */
  divisao: { socio_id: string | null; horas: number }[];
  /** A mesma divisão em horas deste voo (peso / soma × horas) — para mostrar. */
  divisaoHoras: { socio_id: string | null; horas: number }[];
  /**
   * A parte de cada sócio nas horas deste voo, como o Fechamento conta
   * (v_voo_socio): voo de um sócio → tudo dele; voo da sociedade, translado e
   * teste → dividido entre os sócios; voo dividido → pela divisão.
   * Só vem de listarVoos.
   */
  partes: Record<string, number>;
  piloto: string | null;
  origem: string | null;
  destino: string | null;
  escalas: string[];
  horas_pernas: number[];
  combustivel_pernas: number[];
  /** Leitura do horímetro no pouso de cada perna (perna a perna). */
  horimetro_pernas: number[];
  pernas_concluidas: number;
  horimetro_inicial: number | null;
  horimetro_final: number | null;
  horas: number;
  /** Hora da decolagem e do pouso (HH:MM) — a revisão conta esse tempo. */
  hora_decolagem: string | null;
  hora_pouso: string | null;
  /** Decolagem e pouso de cada trecho (HH:MM), na ordem em que aconteceram. */
  pernas_decolagem: (string | null)[];
  pernas_pouso: (string | null)[];
  combustivel_inicial_l: number | null;
  combustivel_final_l: number | null;
  pousos: number;
  natureza: NaturezaVoo;
  status: "RASCUNHO" | "CONFIRMADO";
  pendente_horimetro: boolean;
  observacao: string | null;
  foto_horimetro_inicial: string | null;
  foto_horimetro_final: string | null;
  autor_id: string | null;
};

export type FiltroVoos = {
  /**
   * Um sócio (id): os voos em que ele tem PARTE — os por conta dele, os da
   * sociedade/translado/teste e os divididos com ele —, como no Fechamento.
   * "SOCIEDADE": os voos por conta da sociedade.
   */
  socio?: string;
  /** Dois ou mais sócios (ids): os voos em que QUALQUER um deles tem parte. Manda sobre `socio`. */
  socios?: string[];
  /** Com sócio escolhido: só os voos por conta dele (o filtro de antes de 01/12/2026). */
  soPorConta?: boolean;
  /** Traz a parte de cada sócio em cada voo (uma consulta a mais; a tela de Voos e a exportação pedem). */
  comPartes?: boolean;
  de?: string;
  ate?: string;
  natureza?: string;
  aerodromo?: string;
  pendentes?: boolean;
};

const SELECT = `id, data, data_volta, socio_id, origem, destino, escalas, horas_pernas, combustivel_pernas, horimetro_pernas, pernas_concluidas, horimetro_inicial, horimetro_final, horas, hora_decolagem, hora_pouso, pernas_decolagem, pernas_pouso,
  combustivel_inicial_l, combustivel_final_l, pousos, natureza, status, pendente_horimetro, observacao,
  foto_horimetro_inicial, foto_horimetro_final, autor_id,
  socios ( apelido ), pilotos ( nome ), voo_socios ( socio_id, horas )`;

type LinhaBruta = {
  id: string; data: string; data_volta?: string | null; socio_id: string | null; origem: string | null; destino: string | null; escalas: string[] | null; horas_pernas: (string | number)[] | null; combustivel_pernas: (string | number)[] | null; horimetro_pernas?: (string | number)[] | null; pernas_concluidas?: number | null;
  horimetro_inicial: string | null; horimetro_final: string | null; horas: string; hora_decolagem?: string | null; hora_pouso?: string | null;
  pernas_decolagem?: (string | null)[] | null; pernas_pouso?: (string | null)[] | null;
  combustivel_inicial_l: string | null; combustivel_final_l: string | null; pousos: number;
  natureza: NaturezaVoo; status: "RASCUNHO" | "CONFIRMADO"; pendente_horimetro: boolean; observacao: string | null;
  foto_horimetro_inicial: string | null; foto_horimetro_final: string | null; autor_id: string | null;
  socios: { apelido: string } | null; pilotos: { nome: string } | null;
  voo_socios?: { socio_id: string | null; horas: string | number }[] | null;
};

function n(v: string | null): number | null {
  return v === null ? null : Number(v);
}

/** Pesos da divisão → horas do voo (um décimo; a sobra vai para a maior parte). Sem horas, mostra os pesos. */
function emHoras(partes: { socio_id: string | null; horas: number }[], horasVoo: number) {
  const total = partes.reduce((t, p) => t + p.horas, 0);
  if (partes.length === 0 || total <= 0 || horasVoo <= 0) return [...partes].sort((a, b) => b.horas - a.horas);
  const r = partes.map((p) => ({ socio_id: p.socio_id, horas: Math.round((p.horas / total) * horasVoo * 10) / 10 })).sort((a, b) => b.horas - a.horas);
  const sobra = Math.round((horasVoo - r.reduce((t, p) => t + p.horas, 0)) * 10) / 10;
  r[0].horas = Math.round((r[0].horas + sobra) * 10) / 10;
  return r;
}

function mapear(v: LinhaBruta): VooLinha {
  return {
    id: v.id,
    data: v.data,
    data_volta: v.data_volta ?? null,
    socio_id: v.socio_id,
    socio: v.socios?.apelido ?? null,
    divisao: (v.voo_socios ?? []).map((d) => ({ socio_id: d.socio_id, horas: Number(d.horas) })).sort((a, b) => b.horas - a.horas),
    partes: {},
    divisaoHoras: emHoras((v.voo_socios ?? []).map((d) => ({ socio_id: d.socio_id, horas: Number(d.horas) })), Number(v.horas ?? 0)),
    piloto: v.pilotos?.nome ?? null,
    origem: v.origem,
    destino: v.destino,
    escalas: v.escalas ?? [],
    horas_pernas: (v.horas_pernas ?? []).map(Number),
    combustivel_pernas: (v.combustivel_pernas ?? []).map(Number),
    horimetro_pernas: (v.horimetro_pernas ?? []).map(Number),
    pernas_concluidas: Number(v.pernas_concluidas ?? 0),
    horimetro_inicial: n(v.horimetro_inicial),
    horimetro_final: n(v.horimetro_final),
    horas: Number(v.horas),
    hora_decolagem: (v.hora_decolagem ?? null)?.slice(0, 5) ?? null,
    hora_pouso: (v.hora_pouso ?? null)?.slice(0, 5) ?? null,
    pernas_decolagem: (v.pernas_decolagem ?? []).map((h) => (h ? h.slice(0, 5) : null)),
    pernas_pouso: (v.pernas_pouso ?? []).map((h) => (h ? h.slice(0, 5) : null)),
    combustivel_inicial_l: n(v.combustivel_inicial_l),
    combustivel_final_l: n(v.combustivel_final_l),
    pousos: v.pousos,
    natureza: v.natureza,
    status: v.status,
    pendente_horimetro: v.pendente_horimetro,
    observacao: v.observacao,
    foto_horimetro_inicial: v.foto_horimetro_inicial,
    foto_horimetro_final: v.foto_horimetro_final,
    autor_id: v.autor_id,
  };
}

/**
 * Mês ("AAAA-MM") ou De/Até → o período do filtro. O mês, quando vem, manda.
 */
export function periodoDoFiltro(p: { mes?: string; de?: string; ate?: string }): { de?: string; ate?: string } {
  if (p.mes && /^\d{4}-\d{2}$/.test(p.mes)) {
    const [a, m] = p.mes.split("-").map(Number);
    const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
    return { de: `${p.mes}-01`, ate: `${p.mes}-${String(ultimo).padStart(2, "0")}` };
  }
  return { de: p.de || undefined, ate: p.ate || undefined };
}

/** A parte de cada sócio em cada voo do período (v_voo_socio, de mil em mil linhas). */
async function partesDosVoos(supabase: Awaited<ReturnType<typeof criarClienteServidor>>, aeronaveId: string, de?: string, ate?: string) {
  const partes = new Map<string, Record<string, number>>();
  for (let desde = 0; ; desde += 1000) {
    let q = supabase.from("v_voo_socio").select("voo_id, socio_id, horas").eq("aeronave_id", aeronaveId).order("voo_id").order("socio_id").range(desde, desde + 999);
    if (de) q = q.gte("data", de);
    if (ate) q = q.lte("data", ate);
    const { data, error } = await q;
    if (error) throw new Error(`Partes dos voos: ${error.message}`);
    for (const l of (data ?? []) as { voo_id: string; socio_id: string | null; horas: string | number }[]) {
      if (!l.socio_id) continue;
      const do_voo = partes.get(l.voo_id) ?? {};
      do_voo[l.socio_id] = Math.round(((do_voo[l.socio_id] ?? 0) + Number(l.horas)) * 10) / 10;
      partes.set(l.voo_id, do_voo);
    }
    if ((data ?? []).length < 1000) break;
  }
  return partes;
}

/** `socio` da URL (pode vir repetido) → filtro. "SOCIEDADE" só vale sozinho. */
export function filtroDeSocios(daUrl: string | string[] | undefined): Pick<FiltroVoos, "socio" | "socios"> {
  const marcados = [...new Set([daUrl ?? []].flat().filter(Boolean))];
  if (marcados.length <= 1) return { socio: marcados[0] };
  const ids = marcados.filter((s) => s !== "SOCIEDADE");
  return ids.length === 1 ? { socio: ids[0] } : { socios: ids };
}

/** Os sócios escolhidos no filtro (um ou vários); vazio = todos ou só a sociedade. */
export function sociosDoFiltro(filtro: FiltroVoos): string[] {
  if (filtro.socios?.length) return filtro.socios;
  return filtro.socio && filtro.socio !== "SOCIEDADE" ? [filtro.socio] : [];
}

export async function listarVoos(aeronaveId: string, filtro: FiltroVoos = {}, limite = 500): Promise<VooLinha[]> {
  const supabase = await criarClienteServidor();
  // Sócio com a parte dele: o filtro é feito depois de saber as partes, então a busca não pode cortar antes.
  const escolhidos = sociosDoFiltro(filtro);
  const pelaParte = escolhidos.length > 0 && !filtro.soPorConta;
  let q = supabase
    .from("voos")
    .select(SELECT)
    .eq("aeronave_id", aeronaveId)
    .is("deleted_at", null)
    .order("data", { ascending: false })
    .order("horimetro_inicial", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(pelaParte ? Math.max(limite, 5000) : limite);

  if (escolhidos.length > 0) {
    if (filtro.soPorConta) q = q.in("socio_id", escolhidos);
  } else if (filtro.socio === "SOCIEDADE") q = q.is("socio_id", null);
  if (filtro.de) q = q.gte("data", filtro.de);
  if (filtro.ate) q = q.lte("data", filtro.ate);
  if (filtro.natureza) q = q.eq("natureza", filtro.natureza);
  if (filtro.aerodromo && /^[A-Z0-9]{4}$/.test(filtro.aerodromo)) q = q.or(`origem.eq.${filtro.aerodromo},destino.eq.${filtro.aerodromo},escalas.cs.{${filtro.aerodromo}}`);
  if (filtro.pendentes) q = q.or("status.eq.RASCUNHO,pendente_horimetro.eq.true,and(horimetro_final.is.null,horimetro_inicial.not.is.null)");

  // Acima de mil (exportação, dias com o avião), de mil em mil: o Supabase corta em 1.000 sem avisar.
  const maximo = pelaParte ? Math.max(limite, 5000) : limite;
  const data = maximo > 1000 ? await emPaginas<unknown>(q.order("id"), maximo, "Voos") : await (async () => {
    const r = await q;
    if (r.error) throw new Error(`Voos: ${r.error.message}`);
    return r.data ?? [];
  })();
  let voos = (data as unknown as LinhaBruta[]).map(mapear);
  if (!filtro.comPartes && !pelaParte) return voos;
  const partes = await partesDosVoos(supabase, aeronaveId, filtro.de, filtro.ate);
  for (const v of voos) v.partes = partes.get(v.id) ?? {};
  // "Só os por conta deles": cada voo conta só para o sócio em cujo nome foi lançado (com vários
  // marcados, o voo dividido de um não pode entrar também no total do outro).
  if (filtro.soPorConta && escolhidos.length > 0) for (const v of voos) v.partes = v.socio_id && v.socio_id in v.partes ? { [v.socio_id]: v.partes[v.socio_id] } : {};
  if (pelaParte) {
    voos = voos.filter((v) => escolhidos.some((s) => v.socio_id === s || s in v.partes)).slice(0, limite);
  }
  return voos;
}

export async function buscarVoo(id: string): Promise<VooLinha | null> {
  const supabase = await criarClienteServidor();
  const { data, error } = await supabase.from("voos").select(SELECT).eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) throw new Error(`Voo: ${error.message}`);
  return data ? mapear(data as unknown as LinhaBruta) : null;
}

/** "SNTF → SDIY → SIFC" */
export function trecho(v: { origem: string | null; escalas?: string[]; destino: string | null }): string {
  return [v.origem ?? "?", ...(v.escalas ?? []), v.destino ?? "?"].join(" → ");
}

/** Último horímetro confirmado da aeronave — de onde o próximo voo começa. */
export async function ultimoHorimetro(aeronaveId: string): Promise<number | null> {
  const supabase = await criarClienteServidor();
  const { data, error } = await supabase.rpc("ultimo_horimetro", { p_aeronave: aeronaveId });
  if (error) return null;
  return data === null ? null : Number(data);
}

/** Voo em aberto: decolou e ainda não tem pouso — nem horímetro final, nem hora do pouso, nem horas informadas. */
export async function vooEmAberto(aeronaveId: string): Promise<VooLinha | null> {
  const supabase = await criarClienteServidor();
  const { data } = await supabase
    .from("voos")
    .select(SELECT)
    .eq("aeronave_id", aeronaveId)
    .is("deleted_at", null)
    .is("horimetro_final", null)
    .is("horas_informadas", null)
    .is("hora_pouso", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? mapear(data as unknown as LinhaBruta) : null;
}

/**
 * Onde o avião está: o destino do último voo fechado. Fora da base, o
 * próximo voo é a volta — de outro dia, com a própria data (cada perna é um
 * voo, como no diário de bordo).
 */
export async function ondeEstaAviao(aeronaveId: string): Promise<VooLinha | null> {
  const supabase = await criarClienteServidor();
  const { data } = await supabase
    .from("voos")
    .select(SELECT)
    .eq("aeronave_id", aeronaveId)
    .is("deleted_at", null)
    .or("horimetro_final.not.is.null,horas_informadas.not.is.null,hora_pouso.not.is.null")
    .order("data", { ascending: false })
    .order("horimetro_final", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? mapear(data as unknown as LinhaBruta) : null;
}

/** Horas e voos por sócio no mês, com o uso comum já dividido. */
export async function horasPorSocioNoMes(aeronaveId: string, mes: string) {
  const supabase = await criarClienteServidor();
  const { data, error } = await supabase
    .from("v_socio_mes")
    .select("socio_id, apelido, cor, mes, horas, voos, custo")
    .eq("mes", mes)
    .order("apelido");
  if (error) throw new Error(`Horas do mês: ${error.message}`);
  return (data ?? []).map((l) => ({ ...l, horas: Number(l.horas), custo: Number(l.custo), voos: Number(l.voos) }));
}

/** Horas acumuladas por sócio num período (para o painel e para a agenda). */
export async function horasPorSocio(aeronaveId: string, de: string, ate: string) {
  const supabase = await criarClienteServidor();
  const { data, error } = await supabase.rpc("horas_por_socio", { p_aeronave: aeronaveId, p_inicio: de, p_fim: ate });
  if (error) throw new Error(`Horas por sócio: ${error.message}`);
  return ((data ?? []) as { socio_id: string; horas: string }[]).map((l) => ({ socio_id: l.socio_id, horas: Number(l.horas) }));
}

/** Data do primeiro voo lançado (subtítulo do acumulado). */
export async function primeiroVoo(aeronaveId: string): Promise<string | null> {
  const supabase = await criarClienteServidor();
  const { data } = await supabase
    .from("voos")
    .select("data")
    .eq("aeronave_id", aeronaveId)
    .is("deleted_at", null)
    .order("data")
    .limit(1)
    .maybeSingle();
  return data?.data ?? null;
}

/** URL assinada para mostrar a foto do horímetro (15 min). */
export async function urlDaFoto(caminho: string | null): Promise<string | null> {
  if (!caminho) return null;
  const supabase = await criarClienteServidor();
  const { data } = await supabase.storage.from("horimetro").createSignedUrl(caminho, 900);
  return data?.signedUrl ?? null;
}
