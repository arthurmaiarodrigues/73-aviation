"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { notificar } from "@/lib/push";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { criarClienteServidor } from "@/lib/supabase/server";
import { aeronaveAtiva } from "@/lib/dados/cadastros";
import { hoje, lerNumero, reais } from "@/lib/formato";
import { CRITERIOS, veValores, type CriterioRateio } from "@/lib/tipos";

export type Resultado = { ok: boolean; mensagem: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function texto(form: FormData, campo: string): string | null {
  const v = form.get(campo);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

const uuid = (form: FormData, campo: string) => {
  const t = texto(form, campo);
  return t && UUID.test(t) ? t : null;
};

function traduzir(mensagem: string): string {
  if (/está fechado|precisa somar 100/.test(mensagem)) return mensagem;
  if (/row-level security/i.test(mensagem)) return "Sem permissão para gravar esta despesa.";
  if (/despesas_direto_tem_socio/.test(mensagem)) return "Rateio direto precisa do sócio.";
  return mensagem;
}

/** Lê os percentuais manuais do formulário (campo `pct_<socio_id>`). */
function percentuaisManuais(form: FormData): { socio_id: string; percentual: number }[] {
  const lista: { socio_id: string; percentual: number }[] = [];
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("pct_") || typeof v !== "string") continue;
    const id = k.slice(4);
    const n = lerNumero(v);
    if (UUID.test(id) && n !== null && n > 0) lista.push({ socio_id: id, percentual: n });
  }
  return lista;
}

type Campos = {
  data: string;
  descricao: string;
  fornecedor_id: string | null;
  categoria_id: number;
  valor: number;
  desconto: number;
  pagador_socio_id: string | null;
  pago_pelos_socios: boolean;
  criterio: CriterioRateio;
  socio_direto_id: string | null;
  periodo_inicio: string | null;
  periodo_fim: string | null;
  comprovante_path: string | null;
  observacao: string | null;
  itens: ItemDaNota[];
  /** Rateio "pelo voo" (v49): a despesa vai para quem estava no voo, na divisão dele. */
  rateio_pelo_voo: boolean;
  /** Só vai junto quando é pelo voo — fora disso não mexe no voo já ligado. */
  voo_id?: string;
};

function lerCampos(form: FormData): { ok: true; campos: Campos; manuais: { socio_id: string; percentual: number }[] } | { ok: false; mensagem: string } {
  const descricao = texto(form, "descricao");
  if (!descricao) return { ok: false, mensagem: "Descreva a despesa." };
  const valor = lerNumero(form.get("valor"));
  if (valor === null || valor < 0) return { ok: false, mensagem: "Informe o valor." };
  const desconto = lerNumero(form.get("desconto")) ?? 0;
  if (desconto > 0 && valor <= 0) return { ok: false, mensagem: "O desconto não pode ser maior que o valor da nota." };
  const categoria_id = Number(texto(form, "categoria_id"));
  if (!Number.isInteger(categoria_id)) return { ok: false, mensagem: "Escolha a categoria." };
  // "Pelo voo" é IGUAL no banco + rateio_pelo_voo: o que não casar com o voo segue igual.
  const pedido = texto(form, "criterio") ?? "IGUAL";
  const itens = itensDaNota(form);
  // "Pelo voo" sem voo escolhido, mas com os itens ligados aos voos deles:
  // os itens já dizem quem paga; o que sobrar vai igual.
  const vooEscolhido = pedido === "PELO_VOO" ? uuid(form, "voo_rateio") : null;
  const peloVoo = pedido === "PELO_VOO" && (vooEscolhido !== null || !itens.some((i) => i.voo_id));
  const vooRateio = peloVoo ? vooEscolhido : null;
  if (peloVoo && !vooRateio) return { ok: false, mensagem: "Rateio pelo voo: escolha o voo." };
  const criterio = (peloVoo ? "IGUAL" : pedido) as CriterioRateio;
  if (!CRITERIOS.includes(criterio)) return { ok: false, mensagem: "Critério de rateio inválido." };
  const socio_direto_id = uuid(form, "socio_direto_id");
  if (criterio === "DIRETO" && !socio_direto_id) return { ok: false, mensagem: "Rateio direto: escolha o sócio." };

  const manuais = criterio === "MANUAL" ? percentuaisManuais(form) : [];
  if (criterio === "MANUAL") {
    const soma = manuais.reduce((s, m) => s + m.percentual, 0);
    if (Math.abs(soma - 100) > 0.01) return { ok: false, mensagem: `Os percentuais somam ${soma.toFixed(2).replace(".", ",")} %; precisam somar 100 %.` };
  }

  const usaHoras = criterio === "POR_HORAS" || itens.some((i) => i.criterio === "POR_HORAS");
  const pagadorBruto = texto(form, "pagador");
  return {
    ok: true,
    manuais,
    campos: {
      data: texto(form, "data") ?? hoje(),
      descricao,
      fornecedor_id: uuid(form, "fornecedor_id"),
      categoria_id,
      valor,
      desconto,
      pagador_socio_id: pagadorBruto && pagadorBruto !== "CAIXA" && pagadorBruto !== "SOCIOS" && UUID.test(pagadorBruto) ? pagadorBruto : null,
      // cada sócio pagou a parte dele direto: fora do caixa e fora do extrato
      pago_pelos_socios: pagadorBruto === "SOCIOS",
      criterio,
      socio_direto_id: criterio === "DIRETO" ? socio_direto_id : null,
      // o período vale para a despesa por horas e para os itens por horas (v53)
      periodo_inicio: usaHoras ? texto(form, "periodo_inicio") : null,
      periodo_fim: usaHoras ? texto(form, "periodo_fim") : null,
      comprovante_path: texto(form, "comprovante_path"),
      observacao: texto(form, "observacao"),
      itens,
      rateio_pelo_voo: peloVoo,
      ...(vooRateio ? { voo_id: vooRateio } : {}),
    },
  };
}

/** Quem pagou e quanto, quando a despesa foi dividida entre vários sócios. */
function pagadoresDoForm(form: FormData): { socio_id: string; valor: number }[] {
  const socios = form.getAll("pagador_socio").map(String);
  const valores = form.getAll("pagador_valor").map(String);
  return socios
    .map((socio_id, i) => ({ socio_id, valor: lerNumero(valores[i]) ?? 0 }))
    .filter((p) => (UUID.test(p.socio_id) || p.socio_id === "CAIXA") && p.valor > 0);
}

/**
 * Itens discriminados na nota (campo `itens_json`). Item com `voo_id` é
 * cobrado de quem estava naquele voo (o banco faz a conta, schema_v47); item
 * com `criterio` (IGUAL ou POR_HORAS) tem divisão própria (v53). O voo manda.
 */
type ItemDaNota = { descricao: string; valor: number; voo_id?: string; criterio?: "IGUAL" | "POR_HORAS" };
function itensDaNota(form: FormData): ItemDaNota[] {
  const bruto = texto(form, "itens_json");
  if (!bruto) return [];
  try {
    const lista = JSON.parse(bruto) as { descricao?: string; valor?: number; voo_id?: string | null; criterio?: string | null }[];
    return lista
      .map((i) => ({
        descricao: String(i.descricao ?? "").trim().toUpperCase().slice(0, 120),
        valor: Math.round(Number(i.valor ?? 0) * 100) / 100,
        ...(typeof i.voo_id === "string" && UUID.test(i.voo_id)
          ? { voo_id: i.voo_id }
          : i.criterio === "IGUAL" || i.criterio === "POR_HORAS"
            ? { criterio: i.criterio as "IGUAL" | "POR_HORAS" }
            : {}),
      }))
      .filter((i) => i.descricao && Number.isFinite(i.valor) && i.valor > 0)
      .slice(0, 100);
  } catch {
    return [];
  }
}

/** Rateio MANUAL: o banco grava os percentuais e fecha os centavos. */
async function gravarManuais(despesaId: string, manuais: { socio_id: string; percentual: number }[]) {
  const supabase = await criarClienteServidor();
  const { error } = await supabase.rpc("definir_rateio_manual", { p_despesa: despesaId, p_percentuais: manuais });
  if (error) throw new Error(traduzir(error.message));
}

/**
 * Vários pagadores: grava quem colocou quanto (o banco confere a soma).
 * Fora dessa opção, limpa a lista para a despesa voltar a ter um pagador só.
 */
async function gravarPagadores(despesaId: string, form: FormData): Promise<string | null> {
  const varios = form.get("pagador") === "VARIOS";
  const partes = varios ? pagadoresDoForm(form) : [];
  if (varios && partes.length === 0) return "Informe quem pagou e quanto.";
  const supabase = await criarClienteServidor();
  const { error } = await supabase.rpc("definir_pagadores", { p_despesa: despesaId, p_partes: partes });
  return error ? traduzir(error.message) : null;
}

export async function salvarDespesa(_anterior: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veValores(usuario.perfil)) return { ok: false, mensagem: "Sem acesso." };

  const lido = lerCampos(form);
  if (!lido.ok) return lido;
  // "Mais de um pagou": a soma confere ANTES de gravar. Antes a despesa entrava,
  // o banco recusava a lista e ela ficava como saída do caixa — e quem lançava
  // de novo deixava a despesa em dobro.
  if (form.get("pagador") === "VARIOS") {
    const partes = pagadoresDoForm(form);
    if (partes.length === 0) return { ok: false, mensagem: "Informe quem pagou e quanto." };
    const soma = Math.round(partes.reduce((t, p) => t + p.valor, 0) * 100) / 100;
    if (Math.abs(soma - lido.campos.valor) >= 0.01) {
      return { ok: false, mensagem: `Quem pagou soma ${reais(soma)}, mas a despesa é de ${reais(lido.campos.valor)}. Acerte os valores.` };
    }
  }
  const aeronave = await aeronaveAtiva();

  const supabase = await criarClienteServidor();

  // Toque duplo: a mesma despesa (data, valor, descrição), do mesmo autor, nos últimos 5 minutos.
  const { data: repetida } = await supabase
    .from("despesas")
    .select("id")
    .eq("autor_id", user.id)
    .eq("data", lido.campos.data)
    .eq("valor", lido.campos.valor)
    .eq("descricao", lido.campos.descricao.toUpperCase().replace(/\s+/g, " "))
    .is("deleted_at", null)
    .gte("created_at", new Date(Date.now() - 5 * 60 * 1000).toISOString())
    .limit(1)
    .maybeSingle();
  if (repetida) redirect(`/despesas/${repetida.id}?repetida=1`);

  const { data: criada, error } = await supabase
    .from("despesas")
    .insert({ ...lido.campos, aeronave_id: aeronave.id, autor_id: user.id, status: "APROVADA" })
    .select("id")
    .single();
  if (error) return { ok: false, mensagem: traduzir(error.message) };

  // Se a segunda parte falha, a despesa não fica pela metade (vai para a lixeira).
  const desfazer = async (mensagem: string): Promise<Resultado> => {
    await supabase.from("despesas").update({ deleted_at: new Date().toISOString(), deleted_by: user.id }).eq("id", criada.id);
    return { ok: false, mensagem: `${mensagem} Nada foi gravado — corrija e lance de novo.` };
  };

  if (lido.campos.criterio === "MANUAL") {
    try {
      await gravarManuais(criada.id, lido.manuais);
    } catch (e) {
      return desfazer(e instanceof Error ? e.message : "Falha no rateio manual.");
    }
  }

  const erroPagadores = await gravarPagadores(criada.id, form);
  if (erroPagadores) return desfazer(erroPagadores);

  // Comprovante do pagamento junto do lançamento (acessório: se falhar, anexa-se pela ficha).
  const pagamento = texto(form, "pagamento_path");
  if (pagamento) await supabase.rpc("anexar_pagamento_despesa", { p_despesa: criada.id, p_caminho: pagamento });

  // Avisa cada sócio que tem parte nela (menos quem lançou), depois da resposta.
  const autor = (usuario.socioApelido ?? usuario.nome.split(" ")[0]).toUpperCase();
  after(() => avisarDespesa(criada.id, user.id, autor));

  revalidatePath("/despesas");
  revalidatePath("/extratos");
  revalidatePath("/inicio");
  redirect(`/despesas/${criada.id}?salvo=1`);
}

/**
 * Push e WhatsApp (modelo ppznm_despesa) para cada sócio com parte no rateio
 * da despesa nova, com o valor da parte dele. Quem lançou não recebe.
 * Roda no after(): sem cookies, pela chave secreta. Acessório: nunca lança.
 */
async function avisarDespesa(despesaId: string, autorId: string, autor: string): Promise<void> {
  try {
    const admin = criarClienteAdmin();
    const { data: d } = await admin
      .from("despesas")
      .select("descricao, valor, criterio, rateio_pelo_voo, itens, socios!despesas_socio_direto_id_fkey(apelido)")
      .eq("id", despesaId)
      .maybeSingle();
    if (!d) return;
    const { data: partes } = await admin.from("rateios").select("valor, socios(usuario_id)").eq("despesa_id", despesaId);
    const itens = Array.isArray(d.itens) ? (d.itens as { criterio?: string; voo_id?: string }[]) : [];
    const direto = (d.socios as unknown as { apelido: string } | null)?.apelido;
    const divisao = itens.some((i) => i.criterio || i.voo_id)
      ? "dividida item a item"
      : d.rateio_pelo_voo
        ? "dividida entre quem estava no voo"
        : d.criterio === "POR_HORAS"
          ? "dividida pelas horas voadas"
          : d.criterio === "DIRETO"
            ? `cobrada só de ${direto ?? "um sócio"}`
            : d.criterio === "MANUAL"
              ? "dividida por percentuais"
              : "dividida pela cota de cada sócio";
    const descricao = String(d.descricao);
    const total = reais(Number(d.valor));
    await Promise.all(
      (partes ?? []).map((p) => {
        const usuarioId = (p.socios as unknown as { usuario_id: string | null } | null)?.usuario_id;
        if (!usuarioId || usuarioId === autorId || Number(p.valor) <= 0) return null;
        const parte = reais(Number(p.valor));
        return notificar(
          { usuarios: [usuarioId] },
          {
            titulo: "Nova despesa",
            corpo: `${autor} lançou ${descricao} — ${total}, ${divisao}. Sua parte: ${parte}.`,
            url: `/despesas/${despesaId}`,
            tag: "despesa",
            whatsapp: { modelo: "despesa", lacunas: [autor, `${descricao}, ${divisao}`, total, parte] },
          },
        );
      }),
    );
  } catch (e) {
    console.error("aviso de despesa:", e);
  }
}

export async function editarDespesa(_anterior: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veValores(usuario.perfil)) return { ok: false, mensagem: "Sem acesso." };
  const id = uuid(form, "id");
  if (!id) return { ok: false, mensagem: "Despesa inválida." };

  const lido = lerCampos(form);
  if (!lido.ok) return lido;

  const supabase = await criarClienteServidor();
  const { error } = await supabase.from("despesas").update(lido.campos).eq("id", id);
  if (error) return { ok: false, mensagem: traduzir(error.message) };

  if (lido.campos.criterio === "MANUAL") {
    try {
      await gravarManuais(id, lido.manuais);
    } catch (e) {
      return { ok: false, mensagem: e instanceof Error ? e.message : "Falha no rateio manual." };
    }
  }

  const erroPagadores = await gravarPagadores(id, form);
  if (erroPagadores) return { ok: false, mensagem: erroPagadores };

  revalidatePath("/despesas");
  revalidatePath(`/despesas/${id}`);
  revalidatePath("/extratos");
  revalidatePath("/inicio");
  return { ok: true, mensagem: "Despesa atualizada." };
}

export async function apagarDespesa(id: string): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || usuario?.perfil !== "admin") return { ok: false, mensagem: "Só o administrador apaga despesa." };
  if (!UUID.test(id)) return { ok: false, mensagem: "Despesa inválida." };

  const supabase = await criarClienteServidor();
  const { error } = await supabase.from("despesas").update({ deleted_at: new Date().toISOString(), deleted_by: user.id }).eq("id", id);
  if (error) return { ok: false, mensagem: traduzir(error.message) };

  revalidatePath("/despesas");
  revalidatePath("/extratos");
  revalidatePath("/inicio");
  redirect("/despesas?apagada=1");
}

/**
 * Comprovante do pagamento (PIX, TED, boleto pago) — v54. Admin ou sócio;
 * caminho nulo tira o anexo. Passa mesmo com o mês fechado (é só o papel).
 */
export async function anexarPagamento(id: string, caminho: string | null): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veValores(usuario.perfil)) return { ok: false, mensagem: "Sem permissão para anexar." };
  if (!UUID.test(id)) return { ok: false, mensagem: "Despesa inválida." };
  const supabase = await criarClienteServidor();
  const { error } = await supabase.rpc("anexar_pagamento_despesa", { p_despesa: id, p_caminho: caminho });
  if (error) return { ok: false, mensagem: traduzir(error.message) };
  revalidatePath(`/despesas/${id}`);
  revalidatePath("/despesas");
  return { ok: true, mensagem: caminho ? "Comprovante de pagamento anexado." : "Comprovante de pagamento tirado." };
}

/** Fornecedor novo direto do formulário de despesa. */
export async function criarFornecedor(nome: string, tipo: "PJ" | "PF"): Promise<{ ok: true; id: string; nome: string } | { ok: false; mensagem: string }> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veValores(usuario.perfil)) return { ok: false, mensagem: "Sem acesso." };
  const limpo = nome.trim();
  if (limpo.length < 2) return { ok: false, mensagem: "Nome muito curto." };

  const supabase = await criarClienteServidor();
  const { data, error } = await supabase.from("fornecedores").insert({ nome: limpo, tipo }).select("id, nome").single();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) {
      const { data: existente } = await supabase.from("fornecedores").select("id, nome").ilike("nome", limpo).limit(1).maybeSingle();
      if (existente) return { ok: true, id: existente.id, nome: existente.nome };
    }
    return { ok: false, mensagem: error.message };
  }
  revalidatePath("/cadastros");
  return { ok: true, id: data.id, nome: data.nome };
}
