"use server";

import { revalidatePath } from "next/cache";

import { usuarioDaSessao } from "@/lib/perfil";
import { criarClienteServidor } from "@/lib/supabase/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { veValores } from "@/lib/tipos";
import { caixaAlta, hoje, lerNumero } from "@/lib/formato";
import { notificar } from "@/lib/push";
import { enviarWhatsapp, whatsappConfigurado } from "@/lib/whatsapp";

export type Resultado = { ok: boolean; mensagem: string };
/** Criação de acesso devolve também o link pessoal para mandar. */
export type ResultadoAcesso = Resultado & { link: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function texto(form: FormData, campo: string): string | null {
  const v = form.get(campo);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

async function exigirAdminAcao(): Promise<{ ok: true; id: string } | { ok: false; mensagem: string }> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || usuario?.perfil !== "admin") return { ok: false, mensagem: "Só o administrador altera cadastros." };
  return { ok: true, id: user.id };
}

export async function salvarAeronave(_a: Resultado, form: FormData): Promise<Resultado> {
  const adm = await exigirAdminAcao();
  if (!adm.ok) return adm;
  const id = texto(form, "id");
  if (!id || !UUID.test(id)) return { ok: false, mensagem: "Aeronave inválida." };


  const supabase = await criarClienteServidor();
  const { error } = await supabase
    .from("aeronaves")
    .update({
      matricula: texto(form, "matricula")?.toUpperCase(),
      modelo: texto(form, "modelo")?.toUpperCase(),
      base_icao: texto(form, "base_icao")?.toUpperCase() ?? null,
      capacidade_combustivel_l: lerNumero(form.get("capacidade_combustivel_l")),
      consumo_medio_lh: lerNumero(form.get("consumo_medio_lh")),
      tbo_motor_horas: lerNumero(form.get("tbo_motor_horas")),
    })
    .eq("id", id);
  if (error) return { ok: false, mensagem: error.message };

  // O fundo de reserva por hora é só em /fundo (com o mês a partir do qual
  // vale). Antes, todo "salvar aeronave" gravava o valor do formulário como
  // vigente no mês corrente, mesmo sem ninguém mexer nele.

  revalidatePath("/cadastros");
  revalidatePath("/inicio");
  return { ok: true, mensagem: "Aeronave atualizada." };
}

export async function salvarSocio(_a: Resultado, form: FormData): Promise<Resultado> {
  const adm = await exigirAdminAcao();
  if (!adm.ok) return adm;

  const nome = texto(form, "nome");
  const apelido = texto(form, "apelido");
  if (!nome || !apelido) return { ok: false, mensagem: "Nome e apelido são obrigatórios." };
  const cota = lerNumero(form.get("cota"));
  if (cota === null || cota <= 0 || cota > 100) return { ok: false, mensagem: "Cota entre 0 e 100." };
  const usuarioBruto = texto(form, "usuario_id");

  const campos = {
    nome,
    apelido,
    cpf: texto(form, "cpf"),
    whatsapp: texto(form, "whatsapp"),
    cota,
    cor: texto(form, "cor") ?? "#0E2846",
    ativo_desde: texto(form, "ativo_desde") ?? hoje(),
    ativo_ate: texto(form, "ativo_ate"),
    usuario_id: usuarioBruto && UUID.test(usuarioBruto) ? usuarioBruto : null,
  };

  const supabase = await criarClienteServidor();
  const id = texto(form, "id");
  const { error } = id && UUID.test(id) ? await supabase.from("socios").update(campos).eq("id", id) : await supabase.from("socios").insert(campos);
  if (error) return { ok: false, mensagem: /unique|duplicate/i.test(error.message) ? "Já existe sócio com esse apelido ou esse usuário." : error.message };

  revalidatePath("/cadastros");
  revalidatePath("/inicio");
  return { ok: true, mensagem: "Sócio salvo." };
}

export async function salvarUsuario(_a: Resultado, form: FormData): Promise<Resultado> {
  const adm = await exigirAdminAcao();
  if (!adm.ok) return adm;
  const id = texto(form, "id");
  if (!id || !UUID.test(id)) return { ok: false, mensagem: "Usuário inválido." };
  const perfil = texto(form, "perfil");
  if (!perfil || !["admin", "socio", "piloto", "espectador"].includes(perfil)) return { ok: false, mensagem: "Perfil inválido." };
  if (id === adm.id && perfil !== "admin") return { ok: false, mensagem: "Você não pode tirar o próprio perfil de administrador." };

  const supabase = await criarClienteServidor();
  const { error } = await supabase
    .from("usuarios")
    .update({ nome: texto(form, "nome") ?? undefined, perfil, ativo: form.get("ativo") === "on" || id === adm.id, avisa_whatsapp: form.get("avisa_whatsapp") === "on" })
    .eq("id", id);
  if (error) return { ok: false, mensagem: error.message };
  revalidatePath("/cadastros");
  return { ok: true, mensagem: "Usuário atualizado." };
}

export async function salvarPiloto(_a: Resultado, form: FormData): Promise<Resultado> {
  const adm = await exigirAdminAcao();
  if (!adm.ok) return adm;
  const nome = texto(form, "nome");
  if (!nome) return { ok: false, mensagem: "Informe o nome." };
  const supabase = await criarClienteServidor();
  const id = texto(form, "id");
  const campos = {
    nome,
    licenca: texto(form, "licenca")?.toUpperCase() ?? null,
    validade_licenca: texto(form, "validade_licenca"),
    pix: texto(form, "pix"),
    whatsapp: texto(form, "whatsapp"),
    ativo: form.get("ativo") !== "off",
  };
  const { error } = id && UUID.test(id) ? await supabase.from("pilotos").update(campos).eq("id", id) : await supabase.from("pilotos").insert(campos);
  if (error) return { ok: false, mensagem: error.message };
  revalidatePath("/cadastros");
  return { ok: true, mensagem: "Piloto salvo." };
}

/**
 * Remover piloto: apaga de vez. Voo antigo que apontava para ele fica sem
 * piloto (o registro do voo continua inteiro). Nenhum sócio pilota, então
 * não há vínculo a preservar.
 */
export async function removerPiloto(id: string): Promise<Resultado> {
  const adm = await exigirAdminAcao();
  if (!adm.ok) return adm;
  if (!UUID.test(id)) return { ok: false, mensagem: "Piloto inválido." };
  const supabase = await criarClienteServidor();
  const { data: p } = await supabase.from("pilotos").select("id, nome").eq("id", id).maybeSingle();
  if (!p) return { ok: false, mensagem: "Piloto não encontrado." };
  const { count } = await supabase.from("voos").select("*", { count: "exact", head: true }).eq("piloto_id", id);
  if ((count ?? 0) > 0) {
    const { error } = await supabase.from("voos").update({ piloto_id: null }).eq("piloto_id", id);
    if (error) return { ok: false, mensagem: error.message };
  }
  const { error } = await supabase.from("pilotos").delete().eq("id", id);
  if (error) return { ok: false, mensagem: error.message };
  revalidatePath("/cadastros");
  revalidatePath("/voos");
  return { ok: true, mensagem: `${p.nome} apagado${count ? ` (${count} voo(s) ficaram sem piloto)` : ""}.` };
}

/** Inativar tira o piloto das listas sem apagar (voltou a voar? reativa). */
export async function ativarPiloto(id: string, ativo: boolean): Promise<Resultado> {
  const adm = await exigirAdminAcao();
  if (!adm.ok) return adm;
  if (!UUID.test(id)) return { ok: false, mensagem: "Piloto inválido." };
  const supabase = await criarClienteServidor();
  const { error } = await supabase.from("pilotos").update({ ativo }).eq("id", id);
  if (error) return { ok: false, mensagem: error.message };
  revalidatePath("/cadastros");
  revalidatePath("/voos/novo");
  return { ok: true, mensagem: ativo ? "Piloto reativado." : "Piloto inativado." };
}

export async function salvarFornecedor(_a: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veValores(usuario.perfil)) return { ok: false, mensagem: "Sem acesso." };
  const nome = texto(form, "nome");
  if (!nome) return { ok: false, mensagem: "Informe o nome." };
  const tipo = texto(form, "tipo") === "PF" ? "PF" : "PJ";
  const supabase = await criarClienteServidor();
  const id = texto(form, "id");
  const campos = { nome, tipo, cpf_cnpj: texto(form, "cpf_cnpj"), cidade: texto(form, "cidade") };
  if (id && UUID.test(id)) {
    if (usuario.perfil !== "admin") return { ok: false, mensagem: "Só o administrador altera fornecedor." };
    const { error } = await supabase.from("fornecedores").update({ ...campos, ativo: form.get("ativo") !== "off" }).eq("id", id);
    if (error) return { ok: false, mensagem: error.message };
  } else {
    const { error } = await supabase.from("fornecedores").insert(campos);
    if (error) return { ok: false, mensagem: /unique|duplicate/i.test(error.message) ? "Já existe fornecedor com esse nome." : error.message };
  }
  revalidatePath("/cadastros");
  return { ok: true, mensagem: "Fornecedor salvo." };
}

export async function salvarAerodromo(_a: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return { ok: false, mensagem: "Sem acesso." };
  const icao = texto(form, "icao")?.toUpperCase();
  if (!icao || !/^[A-Z0-9]{4}$/.test(icao)) return { ok: false, mensagem: "Código ICAO de 4 letras." };
  const supabase = await criarClienteServidor();
  const { error } = await supabase.from("aerodromos").upsert({ icao, nome: texto(form, "nome"), cidade: texto(form, "cidade") }, { onConflict: "icao" });
  if (error) return { ok: false, mensagem: /row-level/i.test(error.message) ? "Só o administrador altera aeródromo já cadastrado." : error.message };
  revalidatePath("/cadastros");
  return { ok: true, mensagem: "Aeródromo salvo." };
}

/**
 * Cria o acesso de alguém direto pelo app: faz o login no Auth, grava o
 * perfil e devolve o link pessoal para mandar (WhatsApp, e-mail). O token
 * vai no fragmento (#th=…), que a prévia do WhatsApp não gasta.
 * Usa a chave secreta — só o administrador chega aqui.
 */
export async function criarAcesso(_a: ResultadoAcesso, form: FormData): Promise<ResultadoAcesso> {
  const adm = await exigirAdminAcao();
  if (!adm.ok) return { ok: false, mensagem: adm.mensagem, link: null };

  const email = (texto(form, "email") ?? "").toLowerCase();
  const nome = caixaAlta(texto(form, "nome") ?? "");
  const perfil = texto(form, "perfil") ?? "socio";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, mensagem: "Informe um e-mail válido.", link: null };
  if (!nome) return { ok: false, mensagem: "Informe o nome.", link: null };
  if (!["admin", "socio", "piloto", "espectador"].includes(perfil)) return { ok: false, mensagem: "Perfil inválido.", link: null };

  const admin = criarClienteAdmin();

  // Cria no Auth; se o e-mail já existe, aproveita o login que está lá.
  let usuarioId: string | null = null;
  const { data: criado, error: erroCriar } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { nome },
  });
  if (erroCriar) {
    const jaExiste = erroCriar.status === 422 || /already been registered|already exists/i.test(erroCriar.message);
    if (!jaExiste) return { ok: false, mensagem: `Falha no login: ${erroCriar.message}`, link: null };
    const { data: lista } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    usuarioId = lista?.users.find((u) => u.email?.toLowerCase() === email)?.id ?? null;
    if (!usuarioId) return { ok: false, mensagem: "O e-mail já existe, mas não consegui encontrá-lo.", link: null };
  } else {
    usuarioId = criado.user.id;
  }

  const { error: erroPerfil } = await admin.from("usuarios").upsert({ id: usuarioId, nome, perfil, ativo: true }, { onConflict: "id" });
  if (erroPerfil) return { ok: false, mensagem: `Login criado, mas falhou o perfil: ${erroPerfil.message}`, link: null };

  // Sócio com o mesmo apelido e ainda sem login fica vinculado.
  if (perfil === "socio") {
    const apelido = nome.split(" ")[0];
    const { data: socio } = await admin.from("socios").select("id, usuario_id").eq("apelido", apelido).maybeSingle();
    if (socio && !socio.usuario_id) await admin.from("socios").update({ usuario_id: usuarioId }).eq("id", socio.id);
  }
  if (perfil === "piloto") {
    const { data: piloto } = await admin.from("pilotos").select("id, usuario_id").eq("nome", nome).maybeSingle();
    if (piloto && !piloto.usuario_id) await admin.from("pilotos").update({ usuario_id: usuarioId }).eq("id", piloto.id);
  }

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "https://ppznm.vercel.app";
  const { data: magico, error: erroLink } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const link = erroLink || !magico?.properties?.hashed_token ? null : `${site}/auth/definir-senha#th=${magico.properties.hashed_token}`;

  revalidatePath("/cadastros");
  return {
    ok: true,
    mensagem: link
      ? "Acesso criado. Mande o link abaixo para a pessoa escolher a senha (vale 12 h)."
      : "Acesso criado, mas não consegui gerar o link. Use o botão de link de acesso na linha do usuário.",
    link,
  };
}

/** Novo link de acesso para quem já tem login (esqueceu a senha, link venceu). */
export async function linkDeAcesso(id: string): Promise<ResultadoAcesso> {
  const adm = await exigirAdminAcao();
  if (!adm.ok) return { ok: false, mensagem: adm.mensagem, link: null };
  if (!UUID.test(id)) return { ok: false, mensagem: "Usuário inválido.", link: null };

  const admin = criarClienteAdmin();
  const { data: usuario, error } = await admin.auth.admin.getUserById(id);
  if (error || !usuario?.user?.email) return { ok: false, mensagem: "Não achei o e-mail desse login.", link: null };

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "https://ppznm.vercel.app";
  const { data: magico, error: erroLink } = await admin.auth.admin.generateLink({ type: "magiclink", email: usuario.user.email });
  if (erroLink || !magico?.properties?.hashed_token) return { ok: false, mensagem: `Falha ao gerar o link: ${erroLink?.message ?? "sem token"}`, link: null };
  return { ok: true, mensagem: `Link de ${usuario.user.email} — vale 12 h.`, link: `${site}/auth/definir-senha#th=${magico.properties.hashed_token}` };
}

/**
 * Manda para quem está logado um aviso de teste pelos dois caminhos.
 * Serve para conferir o WhatsApp (modelo aprovado, token, telefone)
 * sem ter de esperar um pedido de reserva de verdade.
 */
/** Manda só o WhatsApp de teste para outro login (admin), para conferir o número da pessoa. */
export async function mandarWhatsappDeTeste(usuarioId: string): Promise<Resultado> {
  const adm = await exigirAdminAcao();
  if (!adm.ok) return adm;
  if (!whatsappConfigurado()) return { ok: false, mensagem: "WhatsApp ainda desligado (falta o token da Meta na Vercel)." };
  const supabase = await criarClienteServidor();
  const { data: u } = await supabase.from("usuarios").select("nome").eq("id", usuarioId).maybeSingle();
  if (!u) return { ok: false, mensagem: "Usuário não encontrado." };
  const nome = (u.nome as string).split(" ")[0].toUpperCase();
  const zap = await enviarWhatsapp([usuarioId], { titulo: "Teste de aviso", tag: "teste", whatsapp: { modelo: "teste", lacunas: [nome] } });
  if (zap > 0) return { ok: true, mensagem: `WhatsApp de teste enviado para ${nome}.` };
  const { data: ultimo } = await supabase
    .from("whatsapp_envios")
    .select("erro, created_at")
    .eq("usuario_id", usuarioId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const recente = ultimo && Date.now() - new Date(ultimo.created_at as string).getTime() < 60_000;
  return { ok: false, mensagem: recente && ultimo?.erro ? `Não saiu: ${ultimo.erro}` : "Não saiu: sem telefone cadastrado para esse login (ou o aviso está desligado)." };
}

export async function mandarAvisoDeTeste(): Promise<Resultado> {
  const adm = await exigirAdminAcao();
  if (!adm.ok) return adm;

  const aviso = {
    titulo: "Teste de aviso",
    corpo: "Se chegou esta mensagem, os avisos do app do PP-ZNM estão funcionando. Nada a fazer.",
    url: "/inicio",
    tag: "teste",
  };
  // Push sem WhatsApp aqui: o WhatsApp vai logo abaixo, para mostrar o erro da Meta.
  const push = await notificar({ usuarios: [adm.id] }, aviso);
  const partes = [`${push} aparelho(s) por push`];

  if (!whatsappConfigurado()) {
    partes.push("WhatsApp ainda desligado (falta o token da Meta na Vercel)");
  } else {
    const { usuario } = await usuarioDaSessao();
    const zap = await enviarWhatsapp([adm.id], { titulo: aviso.titulo, tag: aviso.tag, whatsapp: { modelo: "teste", lacunas: [usuario?.nome.split(" ")[0].toUpperCase() ?? "ADMINISTRADOR"] } });
    if (zap > 0) {
      partes.push("1 mensagem de WhatsApp");
    } else {
      const supabase = await criarClienteServidor();
      const { data: ultimo } = await supabase
        .from("whatsapp_envios")
        .select("erro, created_at")
        .eq("usuario_id", adm.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const recente = ultimo && Date.now() - new Date(ultimo.created_at as string).getTime() < 60_000;
      partes.push(recente && ultimo?.erro ? `WhatsApp não saiu: ${ultimo.erro}` : "WhatsApp não saiu: nenhum telefone cadastrado para o seu login (ou o aviso está desligado)");
    }
  }
  return { ok: true, mensagem: `Enviado: ${partes.join(" · ")}.` };
}
