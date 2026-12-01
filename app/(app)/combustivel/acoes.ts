"use server";

import { revalidatePath } from "next/cache";

import { usuarioDaSessao } from "@/lib/perfil";
import { criarClienteServidor } from "@/lib/supabase/server";
import { aeronaveAtiva } from "@/lib/dados/cadastros";
import { saldoLitrosTanque } from "@/lib/dados/tanque";
import { caixaAlta, hoje, lerNumero } from "@/lib/formato";
import { podeLancar, veValores } from "@/lib/tipos";

export type Resultado = { ok: boolean; mensagem: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIPOS = ["COMPRA", "RETIRADA", "AJUSTE"] as const;

function texto(form: FormData, campo: string): string | null {
  const v = form.get(campo);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

function revalidar() {
  for (const p of ["/combustivel", "/despesas", "/extratos", "/inicio", "/fechamento"]) revalidatePath(p);
}

/**
 * Movimento do tanque do hangar. O banco reflete: COMPRA vira despesa sem
 * rateio (crédito de quem pagou); RETIRADA vira abastecimento valorado pelo
 * preço médio (débito do sócio); AJUSTE só corrige o estoque.
 */
export async function salvarMovimentoTanque(_anterior: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return { ok: false, mensagem: "Sem acesso." };
  if (!podeLancar(usuario.perfil)) return { ok: false, mensagem: "Espectador não lança nem edita." };

  const tipo = texto(form, "tipo") as (typeof TIPOS)[number] | null;
  if (!tipo || !TIPOS.includes(tipo)) return { ok: false, mensagem: "Tipo inválido." };
  // Piloto abastece o avião pelo tanque; compra e medição são dos sócios.
  if (!veValores(usuario.perfil) && tipo !== "RETIRADA") return { ok: false, mensagem: "Sem acesso." };

  const aeronave = await aeronaveAtiva();
  const data = texto(form, "data") ?? hoje();
  const socioBruto = texto(form, "socio_id");
  const socioId = socioBruto && socioBruto !== "SOCIEDADE" && socioBruto !== "CAIXA" && UUID.test(socioBruto) ? socioBruto : null;
  const vooBruto = texto(form, "voo_id");
  const fornecedorBruto = texto(form, "fornecedor_id");

  let litros = lerNumero(form.get("litros"));
  let valor: number | null = null;

  if (tipo === "COMPRA") {
    valor = lerNumero(form.get("valor"));
    if (litros === null || litros <= 0) return { ok: false, mensagem: "Informe os litros comprados." };
    if (valor === null || valor < 0) return { ok: false, mensagem: "Informe o valor pago." };
  } else if (tipo === "RETIRADA") {
    if (litros === null || litros <= 0) return { ok: false, mensagem: "Informe os litros colocados no avião." };
  } else {
    // Medição: a pessoa informa o que a régua marcou; o ajuste é a diferença.
    const medido = lerNumero(form.get("litros_medidos"));
    // O saldo é lido agora, no banco — o que veio da tela pode estar velho
    // (uma retirada lançada entre abrir a tela e salvar deixava o ajuste errado).
    const saldoAtual = await saldoLitrosTanque(aeronave.id);
    if (medido === null || medido < 0) return { ok: false, mensagem: "Informe os litros medidos no tanque." };
    litros = Math.round((medido - (saldoAtual ?? 0)) * 10) / 10;
    if (litros === 0) return { ok: false, mensagem: "A medição bate com o saldo — nada a ajustar." };
  }

  const supabase = await criarClienteServidor();

  // Toque duplo no celular lançava o mesmo movimento duas vezes (aconteceu em
  // 02/11/2026: duas retiradas de 224 L gravadas no mesmo segundo). Movimento
  // idêntico do mesmo autor há poucos minutos é o mesmo lançamento.
  const { data: jaLancado } = await supabase
    .from("tanque_movimentos")
    .select("id")
    .eq("aeronave_id", aeronave.id)
    .eq("tipo", tipo)
    .eq("data", data)
    .eq("litros", litros)
    .eq("autor_id", user.id)
    .is("deleted_at", null)
    .gte("created_at", new Date(Date.now() - 5 * 60_000).toISOString())
    .limit(1);
  if ((jaLancado ?? []).length > 0) {
    return { ok: true, mensagem: `Esse lançamento de ${String(litros).replace(".", ",")} L já havia sido feito agora mesmo — não lancei de novo.` };
  }

  const { error } = await supabase.from("tanque_movimentos").insert({
    aeronave_id: aeronave.id,
    data,
    tipo,
    litros,
    valor,
    socio_id: socioId,
    fornecedor_id: tipo === "COMPRA" && fornecedorBruto && UUID.test(fornecedorBruto) ? fornecedorBruto : null,
    comprovante_path: tipo === "COMPRA" ? texto(form, "comprovante_path") : null,
    voo_id: tipo === "RETIRADA" && vooBruto && UUID.test(vooBruto) ? vooBruto : null,
    observacao: texto(form, "observacao") ? caixaAlta(texto(form, "observacao")!) : null,
    autor_id: user.id,
  });
  if (error) return { ok: false, mensagem: /está fechado|Registre a compra/.test(error.message) ? error.message : `Falha ao gravar: ${error.message}` };

  revalidar();
  return {
    ok: true,
    mensagem:
      tipo === "COMPRA" ? "Compra registrada: o tanque encheu e quem pagou ficou com o crédito." :
      tipo === "RETIRADA" ? (veValores(usuario.perfil) ? "Abastecimento registrado: os litros saíram do tanque e entraram na conta do sócio." : "Abastecimento registrado.") :
      `Ajuste de ${String(litros).replace(".", ",")} L registrado.`,
  };
}

export async function apagarMovimentoTanque(id: string): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veValores(usuario.perfil)) return { ok: false, mensagem: "Sem acesso." };
  if (!UUID.test(id)) return { ok: false, mensagem: "Movimento inválido." };

  const supabase = await criarClienteServidor();
  const { error } = await supabase.from("tanque_movimentos").update({ deleted_at: new Date().toISOString(), deleted_by: user.id }).eq("id", id);
  if (error) return { ok: false, mensagem: error.message };

  revalidar();
  return { ok: true, mensagem: "Movimento apagado." };
}

/**
 * Corrige um movimento já lançado (data, litros, valor, quem, observação).
 * O banco reflete de novo: a compra reajusta a despesa e o preço médio; a
 * retirada reajusta o abastecimento e os litros do sócio.
 */
export async function editarMovimentoTanque(_anterior: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veValores(usuario.perfil)) return { ok: false, mensagem: "Sem acesso." };
  const id = texto(form, "id");
  if (!id || !UUID.test(id)) return { ok: false, mensagem: "Movimento inválido." };

  const supabase = await criarClienteServidor();
  const { data: atual, error: erroBusca } = await supabase.from("tanque_movimentos").select("tipo").eq("id", id).is("deleted_at", null).maybeSingle();
  if (erroBusca) return { ok: false, mensagem: erroBusca.message };
  if (!atual) return { ok: false, mensagem: "Movimento não encontrado." };
  const tipo = atual.tipo as (typeof TIPOS)[number];

  const litros = lerNumero(form.get("litros"));
  if (litros === null || (tipo !== "AJUSTE" && litros <= 0)) return { ok: false, mensagem: "Informe os litros." };
  const valor = tipo === "COMPRA" ? lerNumero(form.get("valor")) : null;
  if (tipo === "COMPRA" && (valor === null || valor < 0)) return { ok: false, mensagem: "Informe o valor pago." };

  const socioBruto = texto(form, "socio_id");
  const fornecedorBruto = texto(form, "fornecedor_id");
  const comprovante = texto(form, "comprovante_path");

  const campos: Record<string, unknown> = {
    data: texto(form, "data") ?? hoje(),
    litros: tipo === "RETIRADA" ? Math.abs(litros) : litros,
    valor,
    socio_id: socioBruto && socioBruto !== "SOCIEDADE" && socioBruto !== "CAIXA" && UUID.test(socioBruto) ? socioBruto : null,
    fornecedor_id: tipo === "COMPRA" && fornecedorBruto && UUID.test(fornecedorBruto) ? fornecedorBruto : null,
    observacao: texto(form, "observacao") ? caixaAlta(texto(form, "observacao")!) : null,
  };
  // Sem anexo novo, o comprovante que já estava lá continua.
  if (comprovante) campos.comprovante_path = comprovante;

  const { error } = await supabase.from("tanque_movimentos").update(campos).eq("id", id);
  if (error) return { ok: false, mensagem: /está fechado|Registre a compra/.test(error.message) ? error.message : `Falha ao gravar: ${error.message}` };

  revalidar();
  return { ok: true, mensagem: "Movimento corrigido." };
}
