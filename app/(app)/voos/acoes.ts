"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { usuarioDaSessao } from "@/lib/perfil";
import { notificar } from "@/lib/push";
import { podeLancar } from "@/lib/tipos";
import { criarClienteServidor } from "@/lib/supabase/server";
import { aeronaveAtiva } from "@/lib/dados/cadastros";
import { ultimoHorimetro } from "@/lib/dados/voos";
import { hoje, lerHorasHm, lerNumero, tempoDeVoo } from "@/lib/formato";
import { NATUREZAS, ehUsoComum, type NaturezaVoo } from "@/lib/tipos";

export type Resultado = { ok: boolean; mensagem: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ICAO = /^[A-Z0-9]{4}$/;

function texto(form: FormData, campo: string): string | null {
  const v = form.get(campo);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

function icao(form: FormData, campo: string): string | null {
  const t = texto(form, campo)?.toUpperCase() ?? null;
  return t && ICAO.test(t) ? t : null;
}

/** Escalas (campos `escala`), só as válidas e na ordem. */
function escalas(form: FormData): string[] {
  return form
    .getAll("escala")
    .map((v) => String(v).trim().toUpperCase())
    .filter((v) => ICAO.test(v));
}

/** Horas (h:mm ou decimal) e combustível de cada perna; soma só se todas as horas estão preenchidas. */
function pernasDoForm(form: FormData, qtdEscalas: number): { horas: number[]; soma: number | null; combustivel: number[] } {
  if (qtdEscalas === 0) return { horas: [], soma: null, combustivel: [] };
  const horas = form.getAll("horas_perna").map((v) => lerHorasHm(String(v)));
  const combustivel = form.getAll("combustivel_perna").map((v) => lerNumero(String(v)));
  const horasOk = horas.length === qtdEscalas + 1 && horas.every((v): v is number => v !== null && v > 0);
  return {
    horas: horasOk ? (horas as number[]) : [],
    soma: horasOk ? Math.round((horas as number[]).reduce((s, v) => s + v, 0) * 10) / 10 : null,
    combustivel: combustivel.length === qtdEscalas + 1 ? combustivel.map((v) => v ?? 0) : [],
  };
}

/** "09:15" do input time; vazio vira null. */
function hora(form: FormData, campo: string): string | null {
  const t = texto(form, campo);
  return t && /^\d{2}:\d{2}(:\d{2})?$/.test(t) ? t.slice(0, 5) : null;
}

function leituraJson(form: FormData, campo: string): unknown {
  const t = texto(form, campo);
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

function traduzir(mensagem: string): string {
  if (/está fechado/.test(mensagem)) return mensagem;
  if (/voos_horimetro_ordem/.test(mensagem)) return "O horímetro final tem de ser maior ou igual ao inicial.";
  if (/voos_socio_por_natureza/.test(mensagem)) return "Voo particular precisa de sócio; uso comum não tem sócio.";
  if (/row-level security/i.test(mensagem)) return "Sem permissão para gravar este voo.";
  if (/origem_check|destino_check/.test(mensagem)) return "Aeródromo em código ICAO de 4 letras (ex.: SNTF).";
  return mensagem;
}

/**
 * Registra o voo. Com horímetro final → CONFIRMADO; sem → RASCUNHO ("estou
 * voando"). Se o horímetro inicial não bate com o último registrado, o
 * buraco vira um voo pendente `SOCIEDADE` para o admin resolver — nada se perde.
 */
export async function salvarVoo(anterior: Resultado, form: FormData): Promise<Resultado> {
  const r = await salvarVooInterno(anterior, form);
  // Voo recusado ao piloto: o administrador fica sabendo na hora, com o
  // motivo (em 11/2026 o piloto ficou dias sem conseguir lançar e ninguém
  // via a mensagem). O redirect do sucesso passa direto pelo await.
  if (!r.ok) {
    const { usuario } = await usuarioDaSessao();
    if (usuario?.perfil === "piloto") {
      await notificar(
        { perfis: ["admin"] },
        {
          titulo: "Voo não salvo",
          corpo: `${usuario.nome.split(" ")[0]} tentou lançar o voo de ${String(form.get("data") ?? "").split("-").reverse().join("/")}: ${r.mensagem}`,
          url: "/voos",
          tag: "voo-recusado",
          whatsapp: {
            modelo: "voo_recusado",
            lacunas: [String(form.get("data") ?? "").split("-").reverse().join("/") || "data não informada", usuario.nome.split(" ")[0].toUpperCase(), r.mensagem],
          },
        },
      );
    }
  }
  return r;
}

async function salvarVooInterno(_anterior: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return { ok: false, mensagem: "Sem sessão." };
  if (!podeLancar(usuario.perfil)) return { ok: false, mensagem: "Espectador não lança nem edita." };

  const aeronave = await aeronaveAtiva();
  const data = texto(form, "data") ?? hoje();
  const natureza = (texto(form, "natureza") ?? "PARTICULAR") as NaturezaVoo;
  if (!NATUREZAS.includes(natureza)) return { ok: false, mensagem: "Natureza inválida." };

  // Divisão informada já no lançamento (sócio + horas; SOCIEDADE = parte de todos).
  const partesForm = form
    .getAll("parte_socio")
    .map((v, i) => ({ socio_id: String(v) === "SOCIEDADE" ? null : String(v), horas: lerNumero(String(form.getAll("parte_horas")[i] ?? "")) ?? 0 }))
    .filter((p) => p.horas > 0 && (p.socio_id === null || UUID.test(p.socio_id)));
  // o responsável do voo é quem tem a maior parte (a parte da sociedade não serve de responsável)
  const maiorParte = partesForm.filter((p) => p.socio_id !== null).sort((a, b) => b.horas - a.horas)[0];

  const socioBruto = texto(form, "socio_id");
  const socioId = ehUsoComum(natureza)
    ? null
    : socioBruto && UUID.test(socioBruto)
      ? socioBruto
      : (maiorParte?.socio_id ?? null);
  if (!ehUsoComum(natureza) && !socioId) return { ok: false, mensagem: "Escolha o sócio responsável pelo voo (ou divida as horas entre sócios)." };
  // Piloto contratado registra o voo em nome do sócio que o contratou (ou da sociedade); o piloto do voo é ele mesmo.
  const pilotoBruto = texto(form, "piloto_id");
  const pilotoId = usuario.pilotoId ?? (pilotoBruto && UUID.test(pilotoBruto) ? pilotoBruto : null);
  if (!pilotoId) return { ok: false, mensagem: "Informe quem pilotou." };

  const origem = icao(form, "origem");
  const destino = icao(form, "destino");
  if (!origem) return { ok: false, mensagem: "Informe a origem (código ICAO, ex.: SNTF)." };

  const hInicial = lerNumero(form.get("horimetro_inicial"));
  const hFinal = lerNumero(form.get("horimetro_final"));
  const escalasLista = escalas(form);
  const pernas = pernasDoForm(form, escalasLista.length);
  const horasInformadas = lerNumero(form.get("horas_informadas")) ?? pernas.soma;
  if (hInicial === null && horasInformadas === null) return { ok: false, mensagem: "Informe o horímetro inicial (ou as horas de cada perna)." };
  if (hFinal !== null && hInicial !== null && hFinal < hInicial) return { ok: false, mensagem: "O horímetro final tem de ser maior que o inicial." };
  if (hFinal !== null && hInicial !== null && hFinal - hInicial > 12) return { ok: false, mensagem: "Mais de 12 h num voo só? Confira os horímetros." };

  // Volta junto: um segundo voo, com a própria data, que começa onde a ida terminou.
  // Só vale "ida e volta" quando a volta tem alguma coisa preenchida (ou a ida
  // pousou sem horímetro, só com a hora): na base o formulário abre em "Ida e
  // volta", e quem só decolava acabava criando um SNTF → X → SNTF em aberto.
  const voltaInformada = Boolean(
    hora(form, "hora_decolagem_volta") || hora(form, "hora_pouso_volta") ||
    lerNumero(form.get("horimetro_final_volta")) !== null || lerNumero(form.get("horimetro_inicial_volta")) !== null,
  );
  const comVolta = form.get("volta") === "on" && voltaInformada;
  const dataVolta = texto(form, "data_volta") ?? data;
  const origemVolta = icao(form, "origem_volta") ?? destino;
  const destinoVolta = icao(form, "destino_volta") ?? origem;
  const hInicialVolta = lerNumero(form.get("horimetro_inicial_volta")) ?? hFinal;
  const hFinalVolta = lerNumero(form.get("horimetro_final_volta"));
  // Sem o horímetro do pouso da ida, ida e volta entram como um voo só (escala no destino).
  const voltaJunta = comVolta && hFinal === null;
  if (comVolta) {
    if (dataVolta < data) return { ok: false, mensagem: "A data da volta não pode ser antes da ida." };
    if (hFinal !== null && hInicialVolta !== null && hInicialVolta < hFinal) return { ok: false, mensagem: "O horímetro da decolagem da volta não pode ser menor que o do pouso da ida." };
    if (hFinalVolta !== null && hInicialVolta !== null && hFinalVolta < hInicialVolta) return { ok: false, mensagem: "O horímetro final da volta tem de ser maior que o da decolagem." };
    if (hFinalVolta !== null && hInicialVolta !== null && hFinalVolta - hInicialVolta > 12) return { ok: false, mensagem: "Mais de 12 h na volta? Confira os horímetros." };
    if (voltaJunta && hFinalVolta !== null && hInicial !== null && hFinalVolta < hInicial) return { ok: false, mensagem: "O horímetro final da volta tem de ser maior que o da decolagem da ida." };
  }
  // Valem as horas do relógio (decolagem → pouso): é por elas que o mecânico
  // agenda a revisão e que o custo por uso divide. Mas só dá para exigir o
  // horário do trecho que JÁ pousou — quem lança "Decolei" ainda não sabe a
  // hora do pouso, e exigir travava o lançamento (02–11/11/2026).
  const decolagem = hora(form, "hora_decolagem");
  const semHorimetroVoo = hInicial === null;        // voo antigo: as horas são digitadas
  const idaFechada = hFinal !== null;
  const voltaFechada = comVolta && hFinalVolta !== null;
  if (!semHorimetroVoo) {
    if (!decolagem) {
      return { ok: false, mensagem: "Informe a hora da decolagem: é o tempo de voo, da decolagem ao pouso, que conta para a revisão e para dividir o custo." };
    }
    if (idaFechada && !hora(form, "hora_pouso")) {
      return { ok: false, mensagem: "Informe a hora do pouso: é o tempo de voo, da decolagem ao pouso, que conta para a revisão e para dividir o custo." };
    }
    // Ida e volta num voo só: o tempo é ida (decolagem → pouso) + volta
    // (decolagem → pouso). Do relógio de ponta a ponta sairia o tempo parado
    // no destino também.
    if (voltaJunta && (!hora(form, "hora_pouso") || !hora(form, "hora_decolagem_volta"))) {
      return { ok: false, mensagem: `Informe a hora do pouso em ${destino ?? "destino"} e a da decolagem da volta: o tempo parado lá não conta como voo.` };
    }
    if (comVolta && !voltaJunta && !hora(form, "hora_decolagem_volta")) {
      return { ok: false, mensagem: "Informe a hora da decolagem da volta." };
    }
    if (voltaFechada && !hora(form, "hora_pouso_volta")) {
      return { ok: false, mensagem: "Informe a hora do pouso da volta: é o tempo de voo que conta para a revisão." };
    }
  }

  // Horário de cada trecho (decolagem → pouso), na ordem: as horas saem da
  // soma deles (schema_v42). Ida e volta num voo só: os dois trechos; voo com
  // escala ainda em aberto: a primeira decolagem, e cada pouso entra pelo app.
  let pernasDecolagem: (string | null)[] = [];
  let pernasPouso: (string | null)[] = [];
  if (voltaJunta) {
    pernasDecolagem = [decolagem, hora(form, "hora_decolagem_volta")];
    pernasPouso = hora(form, "hora_pouso_volta") ? [hora(form, "hora_pouso"), hora(form, "hora_pouso_volta")] : [hora(form, "hora_pouso")];
  } else if (escalasLista.length > 0 && hFinal === null && !hora(form, "hora_pouso") && decolagem) {
    pernasDecolagem = [decolagem];
  }

  const escalasVolta = form.getAll("escala_volta").map((v) => String(v).trim().toUpperCase()).filter((v) => ICAO.test(v));
  const hFinalVoo = voltaJunta ? hFinalVolta : hFinal;
  // Um voo só: SNTF → (escalas da ida) → destino → (escalas da volta) → SNTF
  const escalasVoo = voltaJunta && destino ? [...escalasLista, destino, ...escalasVolta] : escalasLista;
  const destinoVoo = voltaJunta ? destinoVolta : destino;

  const combInicial = (pernas.combustivel[0] ?? null) || lerNumero(form.get("combustivel_inicial_l"));
  const combFinal = lerNumero(form.get("combustivel_final_l"));
  const pousos = Math.max(0, Math.round(lerNumero(form.get("pousos")) ?? 1));

  // A divisão é proporção (v49): não precisa fechar com as horas do voo.
  if (texto(form, "socio_id") === "DIVIDIR" && partesForm.length === 0) {
    return { ok: false, mensagem: "Marque quem estava no voo para dividir." };
  }

  const supabase = await criarClienteServidor();

  // Toque duplo no "Decolei"/"Registrar": o mesmo voo, do mesmo autor, nos
  // últimos 5 minutos, não entra de novo — abre o que já foi gravado.
  {
    let repetido = supabase
      .from("voos")
      .select("id")
      .eq("aeronave_id", aeronave.id)
      .eq("autor_id", user.id)
      .eq("data", data)
      .eq("origem", origem)
      .is("deleted_at", null)
      .gte("created_at", new Date(Date.now() - 5 * 60 * 1000).toISOString());
    repetido = hInicial !== null ? repetido.eq("horimetro_inicial", hInicial) : repetido.is("horimetro_inicial", null);
    repetido = decolagem ? repetido.eq("hora_decolagem", decolagem) : repetido;
    const { data: ja } = await repetido.order("created_at").limit(1).maybeSingle();
    if (ja) redirect(`/voos/${ja.id}?repetido=1`);
  }

  // Continuidade do horímetro: o inicial deste voo deveria ser o final do anterior.
  const ultimo = await ultimoHorimetro(aeronave.id);
  if (ultimo !== null && hInicial !== null && hInicial < ultimo - 0.05 && usuario.perfil !== "admin") {
    return { ok: false, mensagem: `O horímetro inicial (${hInicial.toFixed(1)}) é menor que o último registrado (${ultimo.toFixed(1)}). Confira a foto ou peça ao administrador para corrigir o voo anterior.` };
  }
  if (ultimo !== null && hInicial !== null && hInicial > ultimo + 0.05) {
    const { error } = await supabase.from("voos").insert({
      aeronave_id: aeronave.id,
      data,
      socio_id: null,
      natureza: "SOCIEDADE",
      horimetro_inicial: ultimo,
      horimetro_final: hInicial,
      pousos: 0,
      status: "RASCUNHO",
      pendente_horimetro: true,
      observacao: `SEM REGISTRO: ${(hInicial - ultimo).toFixed(1).replace(".", ",")} H ENTRE O ÚLTIMO VOO E O VOO DE ${data.split("-").reverse().join("/")}. CONFERIR QUEM VOOU.`,
      autor_id: user.id,
    });
    if (error) return { ok: false, mensagem: `Não consegui registrar o buraco de horímetro: ${traduzir(error.message)}` };
  }

  const { data: criado, error } = await supabase
    .from("voos")
    .insert({
      aeronave_id: aeronave.id,
      data,
      data_volta: voltaJunta && dataVolta !== data ? dataVolta : null,
      socio_id: socioId,
      piloto_id: pilotoId,
      origem,
      destino: destinoVoo,
      escalas: escalasVoo,
      horas_pernas: voltaJunta ? [] : pernas.horas,
      combustivel_pernas: voltaJunta ? [] : pernas.combustivel,
      horimetro_inicial: hInicial,
      horimetro_final: hFinalVoo,
      hora_decolagem: hora(form, "hora_decolagem"),
      hora_pouso: voltaJunta ? hora(form, "hora_pouso_volta") : hora(form, "hora_pouso"),
      ...(pernasDecolagem.length ? { pernas_decolagem: pernasDecolagem, pernas_pouso: pernasPouso } : {}),
      // ida e volta num voo só: a ida (e as escalas dela) já pousou
      ...(voltaJunta ? { pernas_concluidas: escalasLista.length + 1 } : {}),
      // sem horímetro, as horas vêm do tempo de voo (decolagem → pouso)
      horas_informadas: hInicial === null ? (horasInformadas ?? (voltaJunta ? null : tempoDeVoo(hora(form, "hora_decolagem"), hora(form, "hora_pouso")))) : null,
      combustivel_inicial_l: combInicial,
      combustivel_final_l: combFinal,
      pousos: voltaJunta ? escalasVoo.length + 1 : pousos,
      natureza,
      observacao: texto(form, "observacao"),
      foto_horimetro_inicial: texto(form, "foto_inicial"),
      foto_horimetro_final: voltaJunta ? texto(form, "foto_final_volta") : texto(form, "foto_final"),
      leitura_ia: { inicial: leituraJson(form, "leitura_inicial"), final: voltaJunta ? leituraJson(form, "leitura_final_volta") : leituraJson(form, "leitura_final") },
      status: hFinalVoo !== null || (hInicial === null && (horasInformadas !== null || hora(form, voltaJunta ? "hora_pouso_volta" : "hora_pouso") !== null)) ? "CONFIRMADO" : "RASCUNHO",
      pendente_horimetro: hInicial === null,
      autor_id: user.id,
    })
    .select("id")
    .single();

  if (error) return { ok: false, mensagem: traduzir(error.message) };

  let avisoDivisao = "";
  // A divisão é proporção (schema_v49): os pesos vão como vieram (1 cada =
  // partes iguais; ou as horas de cada um) e valem para o tempo de voo, que
  // pode nem existir ainda (voo em aberto). Ida e volta separadas: a mesma
  // proporção nos dois.
  const aplicarDivisao = async (vooId: string) => {
    if (partesForm.length === 0) return;
    // um só marcado = voo dele, sem divisão
    if (partesForm.length === 1 && partesForm[0].socio_id !== null) return;
    const { error: erroDivisao } = await supabase.rpc("definir_divisao_voo", { p_voo: vooId, p_partes: partesForm });
    if (erroDivisao) avisoDivisao = erroDivisao.message.replace(/^.*?(?:ERROR|error):\s*/, "");
  };
  await aplicarDivisao(criado.id);

  if (comVolta && !voltaJunta) {
    const { data: volta, error: erroVolta } = await supabase
      .from("voos")
      .insert({
        aeronave_id: aeronave.id,
        data: dataVolta,
        socio_id: socioId,
        piloto_id: pilotoId,
        origem: origemVolta,
        destino: destinoVolta,
        escalas: escalasVolta,
        horimetro_inicial: hInicialVolta,
        horimetro_final: hFinalVolta,
        hora_decolagem: hora(form, "hora_decolagem_volta"),
        hora_pouso: hora(form, "hora_pouso_volta"),
        ...(escalasVolta.length > 0 && hFinalVolta === null && !hora(form, "hora_pouso_volta") && hora(form, "hora_decolagem_volta")
          ? { pernas_decolagem: [hora(form, "hora_decolagem_volta")], pernas_pouso: [] }
          : {}),
        horas_informadas: hInicialVolta === null ? tempoDeVoo(hora(form, "hora_decolagem_volta"), hora(form, "hora_pouso_volta")) : null,
        pousos: escalasVolta.length + 1,
        natureza,
        foto_horimetro_final: texto(form, "foto_final_volta"),
        leitura_ia: { final: leituraJson(form, "leitura_final_volta") },
        status: hFinalVolta !== null ? "CONFIRMADO" : "RASCUNHO",
        autor_id: user.id,
      })
      .select("id")
      .single();
    if (erroVolta) return { ok: false, mensagem: `A ida foi gravada, mas a volta não: ${traduzir(erroVolta.message)}. Registre a volta como "só um trecho".` };
    await aplicarDivisao(volta.id);
    revalidatePath("/voos");
    revalidatePath("/inicio");
    const sufixoVolta = avisoDivisao ? `&divisao=${encodeURIComponent(avisoDivisao)}` : "";
    redirect(hFinalVolta !== null ? `/voos/${volta.id}?salvo=2${sufixoVolta}` : `/voos/${volta.id}?decolou=1${sufixoVolta}`);
  }

  revalidatePath("/voos");
  revalidatePath("/inicio");
  const sufixo = avisoDivisao ? `&divisao=${encodeURIComponent(avisoDivisao)}` : "";
  redirect(hFinalVoo !== null ? `/voos/${criado.id}?salvo=${voltaJunta ? 3 : 1}${sufixo}` : `/voos/${criado.id}?decolou=1${sufixo}`);
}

/** Fecha um voo aberto: foto e horímetro final, combustível final. */
export async function registrarPouso(_anterior: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return { ok: false, mensagem: "Sem sessão." };
  if (!podeLancar(usuario.perfil)) return { ok: false, mensagem: "Espectador não lança nem edita." };

  const id = texto(form, "id");
  if (!id || !UUID.test(id)) return { ok: false, mensagem: "Voo inválido." };

  const hFinal = lerNumero(form.get("horimetro_final"));
  if (hFinal === null) return { ok: false, mensagem: "Informe o horímetro final." };

  // O pouso pelo Início não pedia a hora, então o voo fechava só com o
  // horímetro e as horas saíam erradas (mais altas que o tempo voado).
  const horaPouso = hora(form, "hora_pouso");
  const horaDecolagem = hora(form, "hora_decolagem");
  if (!horaPouso) return { ok: false, mensagem: "Informe a hora do pouso: é o tempo de voo que conta para a revisão." };

  const supabase = await criarClienteServidor();
  const { data: voo } = await supabase.from("voos").select("horimetro_inicial, leitura_ia, destino, hora_decolagem").eq("id", id).maybeSingle();
  if (!voo) return { ok: false, mensagem: "Voo não encontrado." };
  const hInicial = voo.horimetro_inicial === null ? null : Number(voo.horimetro_inicial);
  if (hInicial !== null && hFinal < hInicial) return { ok: false, mensagem: "O horímetro final tem de ser maior que o inicial." };
  if (hInicial !== null && hFinal - hInicial > 12) return { ok: false, mensagem: "Mais de 12 h num voo só? Confira os horímetros." };

  const destino = icao(form, "destino") ?? voo.destino;
  const leituraAnterior = (voo.leitura_ia as Record<string, unknown> | null) ?? {};
  // Pousos intermediários com horímetro: a última perna sai da diferença e o total fecha certinho.
  const { data: pernasVoo } = await supabase.from("voos").select("horimetro_pernas, escalas, pernas_concluidas, pernas_decolagem, pernas_pouso").eq("id", id).maybeSingle();
  // Horário de cada trecho: o pouso final entra na lista; a decolagem do
  // último trecho também, quando ainda faltava (pousou numa escala antes).
  const decs = ((pernasVoo?.pernas_decolagem as (string | null)[] | null) ?? []).map((h) => (h ? h.slice(0, 5) : null));
  const pousosHora = ((pernasVoo?.pernas_pouso as (string | null)[] | null) ?? []).map((h) => (h ? h.slice(0, 5) : null));
  const usaPernas = decs.length > 0 || pousosHora.length > 0;
  if (usaPernas && decs.length <= pousosHora.length) {
    const d = hora(form, "hora_decolagem_perna");
    if (!d) return { ok: false, mensagem: "Informe a hora da decolagem deste último trecho." };
    decs.push(d);
  }
  if (usaPernas) pousosHora.push(horaPouso);
  const leituras = ((pernasVoo?.horimetro_pernas as (string | number)[] | null) ?? []).map(Number);
  const horasPorHorimetro = leituras.length > 0 && hInicial !== null && leituras.length === ((pernasVoo?.escalas as string[] | null) ?? []).length
    ? [...leituras, hFinal].map((h, i, arr) => Math.round((h - (i === 0 ? hInicial : arr[i - 1])) * 10) / 10)
    : null;

  const { error } = await supabase
    .from("voos")
    .update({
      horimetro_final: hFinal,
      destino,
      hora_pouso: horaPouso,
      ...(voo.hora_decolagem ? {} : horaDecolagem ? { hora_decolagem: horaDecolagem } : {}),
      ...(usaPernas ? { pernas_decolagem: decs, pernas_pouso: pousosHora } : {}),
      ...(form.has("escala")
        ? (() => {
            const e = escalas(form);
            const p = pernasDoForm(form, e.length);
            return { escalas: e, horas_pernas: p.horas, combustivel_pernas: p.combustivel };
          })()
        : horasPorHorimetro
          ? { horas_pernas: horasPorHorimetro }
          : {}),
      pernas_concluidas: ((pernasVoo?.escalas as string[] | null) ?? []).length + 1,
      combustivel_final_l: lerNumero(form.get("combustivel_final_l")),
      pousos: Math.max(0, Math.round(lerNumero(form.get("pousos")) ?? 1)),
      foto_horimetro_final: texto(form, "foto_final"),
      leitura_ia: { ...leituraAnterior, final: leituraJson(form, "leitura_final") },
      observacao: texto(form, "observacao") ?? undefined,
      status: "CONFIRMADO",
    })
    .eq("id", id);
  if (error) return { ok: false, mensagem: traduzir(error.message) };

  revalidatePath("/voos");
  revalidatePath(`/voos/${id}`);
  revalidatePath("/inicio");
  redirect(`/voos/${id}?salvo=1`);
}

/** Edição completa (autor ou admin). */
export async function editarVoo(_anterior: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return { ok: false, mensagem: "Sem sessão." };
  if (!podeLancar(usuario.perfil)) return { ok: false, mensagem: "Espectador não lança nem edita." };

  const id = texto(form, "id");
  if (!id || !UUID.test(id)) return { ok: false, mensagem: "Voo inválido." };

  const natureza = (texto(form, "natureza") ?? "PARTICULAR") as NaturezaVoo;
  if (!NATUREZAS.includes(natureza)) return { ok: false, mensagem: "Natureza inválida." };
  const socioBruto = texto(form, "socio_id");
  const socioId = ehUsoComum(natureza) ? null : socioBruto && UUID.test(socioBruto) ? socioBruto : null;
  if (!ehUsoComum(natureza) && !socioId) return { ok: false, mensagem: "Escolha o sócio responsável." };
  const pilotoBruto = texto(form, "piloto_id");

  const hInicial = lerNumero(form.get("horimetro_inicial"));
  const hFinal = lerNumero(form.get("horimetro_final"));
  const escalasLista = escalas(form);
  const pernas = pernasDoForm(form, escalasLista.length);
  const horasInformadas = lerNumero(form.get("horas_informadas")) ?? pernas.soma;
  if (hInicial !== null && hFinal !== null && hFinal < hInicial) return { ok: false, mensagem: "O horímetro final tem de ser maior que o inicial." };

  // Fotos do horímetro: campo vazio mantém o que já estava guardado.
  const fotoIni = texto(form, "foto_inicial");
  const fotoFim = texto(form, "foto_final");
  const leituraIni = leituraJson(form, "leitura_inicial");
  const leituraFim = leituraJson(form, "leitura_final");

  const supabase = await criarClienteServidor();
  let leituraIa: Record<string, unknown> | undefined;
  if (leituraIni || leituraFim) {
    const { data: atual } = await supabase.from("voos").select("leitura_ia").eq("id", id).maybeSingle();
    const anterior = (atual?.leitura_ia as Record<string, unknown> | null) ?? {};
    leituraIa = { ...anterior, ...(leituraIni ? { inicial: leituraIni } : {}), ...(leituraFim ? { final: leituraFim } : {}) };
  }

  const decolagem = hora(form, "hora_decolagem");
  const pouso = hora(form, "hora_pouso");

  // Voo com o horário de cada trecho (pernas): a primeira decolagem e o último
  // pouso acompanham o que foi corrigido aqui — antes o gatilho repunha os
  // horários das pernas e a correção não fazia efeito. Escalas mudadas: as
  // pernas antigas deixam de valer (as horas voltam ao horímetro/relógio).
  const { data: atualPernas } = await supabase.from("voos").select("escalas, pernas_decolagem, pernas_pouso, piloto_id").eq("id", id).maybeSingle();
  const decsAtuais = ((atualPernas?.pernas_decolagem as (string | null)[] | null) ?? []).map((h) => (h ? h.slice(0, 5) : null));
  const pousosAtuais = ((atualPernas?.pernas_pouso as (string | null)[] | null) ?? []).map((h) => (h ? h.slice(0, 5) : null));
  const escalasMudaram = JSON.stringify((atualPernas?.escalas as string[] | null) ?? []) !== JSON.stringify(escalasLista);
  let pernasAtualizadas: { pernas_decolagem: (string | null)[] | null; pernas_pouso: (string | null)[] | null } | null = null;
  if (decsAtuais.length > 0 || pousosAtuais.length > 0) {
    if (escalasMudaram) pernasAtualizadas = { pernas_decolagem: null, pernas_pouso: null };
    else {
      if (decolagem && decsAtuais.length > 0) decsAtuais[0] = decolagem;
      if (pouso && pousosAtuais.length > 0 && pousosAtuais.length === decsAtuais.length) pousosAtuais[pousosAtuais.length - 1] = pouso;
      pernasAtualizadas = { pernas_decolagem: decsAtuais, pernas_pouso: pousosAtuais };
    }
  }
  // Piloto: campo vazio mantém o do voo (piloto inativo não aparece na lista e era apagado sem aviso).
  const pilotoNovo = pilotoBruto && UUID.test(pilotoBruto) ? pilotoBruto : ((atualPernas?.piloto_id as string | null) ?? null);

  const { error } = await supabase
    .from("voos")
    .update({
      data: texto(form, "data") ?? hoje(),
      hora_decolagem: decolagem,
      hora_pouso: pouso,
      ...(pernasAtualizadas ?? {}),
      ...(fotoIni ? { foto_horimetro_inicial: fotoIni } : {}),
      ...(fotoFim ? { foto_horimetro_final: fotoFim } : {}),
      ...(leituraIa ? { leitura_ia: leituraIa } : {}),
      data_volta: (() => {
        const saida = texto(form, "data") ?? hoje();
        const chegada = texto(form, "data_volta");
        return chegada && chegada > saida ? chegada : null;
      })(),
      socio_id: socioId,
      piloto_id: pilotoNovo,
      origem: icao(form, "origem"),
      destino: icao(form, "destino"),
      escalas: escalasLista,
      horas_pernas: pernas.horas,
      combustivel_pernas: pernas.combustivel,
      horimetro_inicial: hInicial,
      horimetro_final: hFinal,
      horas_informadas: hInicial === null ? (horasInformadas ?? tempoDeVoo(decolagem, pouso)) : null,
      combustivel_inicial_l: (pernas.combustivel[0] ?? null) || lerNumero(form.get("combustivel_inicial_l")),
      combustivel_final_l: lerNumero(form.get("combustivel_final_l")),
      pousos: Math.max(0, Math.round(lerNumero(form.get("pousos")) ?? 1)),
      natureza,
      observacao: texto(form, "observacao"),
      pendente_horimetro: form.get("pendente_horimetro") === "on",
      status: hFinal !== null || horasInformadas !== null ? "CONFIRMADO" : "RASCUNHO",
    })
    .eq("id", id);
  if (error) return { ok: false, mensagem: traduzir(error.message) };

  revalidatePath("/voos");
  revalidatePath(`/voos/${id}`);
  revalidatePath("/inicio");
  return { ok: true, mensagem: "Voo atualizado." };
}

/** Soft-delete: só admin. */
export async function apagarVoo(id: string): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || usuario?.perfil !== "admin") return { ok: false, mensagem: "Só o administrador apaga voo." };
  if (!UUID.test(id)) return { ok: false, mensagem: "Voo inválido." };

  const supabase = await criarClienteServidor();
  const { error } = await supabase
    .from("voos")
    .update({ deleted_at: new Date().toISOString(), deleted_by: user.id })
    .eq("id", id);
  if (error) return { ok: false, mensagem: traduzir(error.message) };

  revalidatePath("/voos");
  revalidatePath("/inicio");
  redirect("/voos?apagado=1");
}

/**
 * Pouso de uma perna intermediária (escala): grava o horímetro do pouso
 * (opcional — sem ele a perna fica sem horas próprias), o combustível da
 * próxima decolagem e permite corrigir onde pousou ou acrescentar parada.
 */
export async function registrarPerna(_anterior: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return { ok: false, mensagem: "Sem sessão." };
  if (!podeLancar(usuario.perfil)) return { ok: false, mensagem: "Espectador não lança nem edita." };
  const id = texto(form, "id");
  if (!id || !UUID.test(id)) return { ok: false, mensagem: "Voo inválido." };

  const supabase = await criarClienteServidor();
  const { data: voo } = await supabase.from("voos").select("horimetro_inicial, escalas, horimetro_pernas, horas_pernas, combustivel_pernas, pernas_concluidas, leitura_ia, hora_decolagem, pernas_decolagem, pernas_pouso").eq("id", id).maybeSingle();
  if (!voo) return { ok: false, mensagem: "Voo não encontrado." };
  const escalasAtuais = (voo.escalas as string[] | null) ?? [];
  const concluidas = Number(voo.pernas_concluidas ?? 0);
  if (concluidas >= escalasAtuais.length) return { ok: false, mensagem: "Todas as escalas já pousaram — registre o pouso final." };

  const hInicial = voo.horimetro_inicial === null ? null : Number(voo.horimetro_inicial);
  const leituras = ((voo.horimetro_pernas as (string | number)[] | null) ?? []).map(Number);
  const anterior = leituras.length > 0 ? leituras[leituras.length - 1] : hInicial;
  const leitura = lerNumero(form.get("horimetro_perna"));
  if (leitura !== null && anterior !== null && leitura < anterior) return { ok: false, mensagem: `O horímetro (${leitura.toFixed(1)}) é menor que o da decolagem desta perna (${anterior.toFixed(1)}).` };

  // onde pousou de fato (pode corrigir a escala planejada) e parada extra antes do próximo trecho
  const pousouEm = icao(form, "escala_real") ?? escalasAtuais[concluidas];
  const novaParada = icao(form, "nova_escala");
  const escalasNovas = [...escalasAtuais];
  escalasNovas[concluidas] = pousouEm;
  if (novaParada && novaParada !== pousouEm) escalasNovas.splice(concluidas + 1, 0, novaParada);

  const novasLeituras = leitura !== null ? [...leituras, leitura] : leituras;
  const horasPernas = novasLeituras.length === concluidas + 1 && hInicial !== null
    ? novasLeituras.map((h, i, arr) => Math.round((h - (i === 0 ? hInicial : arr[i - 1])) * 10) / 10)
    : ((voo.horas_pernas as (string | number)[] | null) ?? []).map(Number);
  const combustivel = ((voo.combustivel_pernas as (string | number)[] | null) ?? []).map(Number);
  const combProxima = lerNumero(form.get("combustivel_proxima"));
  if (combProxima !== null) {
    while (combustivel.length < concluidas + 2) combustivel.push(0);
    combustivel[concluidas + 1] = combProxima;
  }
  const leituraAnterior = (voo.leitura_ia as Record<string, unknown> | null) ?? {};
  const leituraIa = leituraJson(form, "leitura_perna");

  // Horário deste trecho (decolagem → pouso na escala): é o tempo de voo que conta.
  const decs = ((voo.pernas_decolagem as (string | null)[] | null) ?? []).map((h) => (h ? h.slice(0, 5) : null));
  const pousosHora = ((voo.pernas_pouso as (string | null)[] | null) ?? []).map((h) => (h ? h.slice(0, 5) : null));
  if (decs.length <= pousosHora.length) {
    const d = hora(form, "hora_decolagem_perna") ?? (decs.length === 0 ? ((voo.hora_decolagem as string | null)?.slice(0, 5) ?? null) : null);
    if (!d) return { ok: false, mensagem: "Informe a hora da decolagem deste trecho." };
    decs.push(d);
  }
  const pousoPerna = hora(form, "hora_pouso_perna");
  if (!pousoPerna) return { ok: false, mensagem: `Informe a hora do pouso em ${pousouEm}.` };
  pousosHora.push(pousoPerna);

  const { error } = await supabase
    .from("voos")
    .update({
      escalas: escalasNovas,
      horimetro_pernas: novasLeituras,
      horas_pernas: horasPernas,
      combustivel_pernas: combustivel,
      pernas_concluidas: concluidas + 1,
      pernas_decolagem: decs,
      pernas_pouso: pousosHora,
      pousos: escalasNovas.length + 1,
      leitura_ia: leituraIa ? { ...leituraAnterior, [`perna_${concluidas + 1}`]: leituraIa } : leituraAnterior,
    })
    .eq("id", id);
  if (error) return { ok: false, mensagem: traduzir(error.message) };

  revalidatePath(`/voos/${id}`);
  revalidatePath("/inicio");
  redirect(`/voos/${id}?perna=1`);
}

/**
 * Divide as horas do voo entre sócios (ou deixa uma parte para a
 * sociedade, dividida igual). Lista vazia volta ao sócio responsável.
 */
export async function definirDivisao(_anterior: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return { ok: false, mensagem: "Sem sessão." };
  if (!podeLancar(usuario.perfil)) return { ok: false, mensagem: "Espectador não lança nem edita." };
  const id = texto(form, "id");
  if (!id || !UUID.test(id)) return { ok: false, mensagem: "Voo inválido." };

  const socios = form.getAll("parte_socio").map((v) => String(v));
  const horas = form.getAll("parte_horas").map((v) => lerNumero(String(v)));
  const partes = socios
    .map((s, i) => ({ socio_id: s === "SOCIEDADE" ? null : s, horas: horas[i] ?? 0 }))
    .filter((p) => p.horas > 0 && (p.socio_id === null || UUID.test(p.socio_id)));

  const supabase = await criarClienteServidor();
  const { error } = await supabase.rpc("definir_divisao_voo", { p_voo: id, p_partes: partes });
  if (error) return { ok: false, mensagem: error.message.replace(/^.*?(?:ERROR|error):\s*/, "") };

  revalidatePath(`/voos/${id}`);
  revalidatePath("/voos");
  revalidatePath("/inicio");
  revalidatePath("/extratos");
  return { ok: true, mensagem: partes.length === 0 ? "Divisão desfeita — o voo volta a ser do sócio responsável." : "Divisão salva. Horas, fundo de reserva e rateios por horas já usam ela." };
}
