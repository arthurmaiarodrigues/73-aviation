"use server";

import { redirect } from "next/navigation";

import { criarClienteServidor } from "@/lib/supabase/server";

export type EstadoLogin = { erro: string | null };

/** Traduz as mensagens do Supabase Auth; nada de inglês para o usuário. */
function traduzirErro(mensagem: string): string {
  const m = mensagem.toLowerCase();
  if (m.includes("invalid login credentials")) return "E-mail ou senha incorretos.";
  if (m.includes("email not confirmed")) return "E-mail ainda não confirmado.";
  if (m.includes("too many requests") || m.includes("rate limit"))
    return "Muitas tentativas seguidas. Espere um minuto e tente de novo.";
  if (m.includes("fetch") || m.includes("network"))
    return "Sem conexão com o servidor. Verifique a internet.";
  return "Não foi possível entrar. Tente novamente.";
}

/**
 * Login como Server Action, de propósito.
 *
 * Com `onSubmit` no cliente, um envio antes da hidratação (celular lento na
 * obra, erro de JS) caía no envio nativo do formulário — que é GET e joga
 * `?email=...&senha=...` na URL, no histórico do navegador e no log do
 * servidor. Como Server Action o envio é POST para o servidor mesmo sem
 * JavaScript, e a senha nunca aparece na barra de endereços.
 */
export async function entrar(
  _anterior: EstadoLogin,
  formulario: FormData,
): Promise<EstadoLogin> {
  const email = String(formulario.get("email") ?? "")
    .trim()
    .toLowerCase();
  const senha = String(formulario.get("senha") ?? "");
  const proximo = String(formulario.get("proximo") ?? "");

  if (!email || !senha) return { erro: "Preencha o e-mail e a senha." };

  const supabase = await criarClienteServidor();
  const { error } = await supabase.auth.signInWithPassword({ email, password: senha });

  if (error) return { erro: traduzirErro(error.message) };

  // Destino só pode ser caminho interno — evita redirecionamento aberto.
  // "/\site.com" passava (o navegador lê a barra invertida como "/"): confere a origem de verdade.
  let destino = "/inicio";
  try {
    const url = new URL(proximo, "https://app.local");
    if (url.origin === "https://app.local" && proximo.startsWith("/") && !/[\\\s]/.test(proximo)) destino = url.pathname + url.search + url.hash;
  } catch {
    destino = "/inicio";
  }
  redirect(destino);
}

export type EstadoEsqueci = { erro: string | null; enviado: boolean };

/**
 * "Esqueci a senha": o Supabase manda o e-mail de redefinição e o link
 * volta para /auth/definir-senha com a sessão no fragmento (#access_token).
 *
 * Cliente próprio, com fluxo implícito e sem guardar sessão: no fluxo PKCE
 * (o padrão do cliente do servidor) o link só funcionaria no mesmo
 * navegador que pediu — e a pessoa pede no computador e abre o e-mail no
 * celular. A resposta é sempre a mesma, exista ou não o e-mail, para a tela
 * não servir de consulta de quem tem acesso.
 */
export async function pedirRedefinicao(
  _anterior: EstadoEsqueci,
  formulario: FormData,
): Promise<EstadoEsqueci> {
  const email = String(formulario.get("email") ?? "")
    .trim()
    .toLowerCase();
  if (!email || !email.includes("@")) return { erro: "Digite o e-mail cadastrado.", enviado: false };

  const { createClient } = await import("@supabase/supabase-js");
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "https://ppznm.vercel.app";
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${site}/auth/definir-senha` });

  if (error) {
    const m = error.message.toLowerCase();
    if (m.includes("rate limit") || m.includes("too many") || m.includes("security purposes"))
      return { erro: "Muitos pedidos seguidos. Espere alguns minutos e tente de novo.", enviado: false };
    if (m.includes("fetch") || m.includes("network"))
      return { erro: "Sem conexão com o servidor. Verifique a internet.", enviado: false };
    // Outros erros (e-mail inexistente etc.) não são mostrados: a resposta é a mesma.
  }
  return { erro: null, enviado: true };
}
