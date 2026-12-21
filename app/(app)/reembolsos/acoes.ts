"use server";

import { revalidatePath } from "next/cache";

import { usuarioDaSessao } from "@/lib/perfil";
import { criarClienteServidor } from "@/lib/supabase/server";
import { aeronaveAtiva } from "@/lib/dados/cadastros";
import { caixaAlta, hoje, lerNumero, reais } from "@/lib/formato";
import { notificar } from "@/lib/push";
import { partesDoRateio } from "@/lib/dados/partes-do-rateio";

export type Resultado = { ok: boolean; mensagem: string; duplicado?: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function texto(form: FormData, campo: string): string | null {
  const v = form.get(campo);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

function revalidar() {
  for (const p of ["/reembolsos", "/despesas", "/inicio"]) revalidatePath(p);
}

/**
 * O piloto lança o que pagou do bolso por conta de um sócio. Entra como
 * despesa DIRETO do sócio, paga por ele (custo dele), marcada com o piloto.
 */
export async function salvarReembolso(_a: Resultado, form: FormData): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || usuario.perfil !== "piloto" || !usuario.pilotoId) return { ok: false, mensagem: "Só o piloto cadastrado lança reembolso." };

  const descricao = texto(form, "descricao");
  const valor = lerNumero(form.get("valor"));
  const socioId = texto(form, "socio_id");
  const categoriaId = Number(texto(form, "categoria_id") ?? "");
  const cidade = texto(form, "cidade");
  if (!descricao) return { ok: false, mensagem: "Descreva o que pagou." };
  if (valor === null || valor <= 0) return { ok: false, mensagem: "Informe o valor." };
  // TODOS_IGUAL: uniforme, salário, CVA, homologação, revisão obrigatória.
  // TODOS_HORAS: manutenção e peças — divide conforme as horas voadas.
  const porHoras = socioId === "TODOS_HORAS";
  // VOO:<id>: voo dividido — vai para quem estava nele, na divisão do voo (v49).
  const vooId = socioId?.startsWith("VOO:") ? socioId.slice(4) : null;
  if (vooId && !UUID.test(vooId)) return { ok: false, mensagem: "Voo inválido." };
  const deTodos = porHoras || !!vooId || socioId === "TODOS" || socioId === "TODOS_IGUAL";
  if (!deTodos && (!socioId || !UUID.test(socioId))) return { ok: false, mensagem: "Escolha quem deve reembolsar." };
  if (!Number.isInteger(categoriaId)) return { ok: false, mensagem: "Escolha a categoria." };
  if (!cidade) return { ok: false, mensagem: "Informe a cidade onde você gastou." };

  const aeronave = await aeronaveAtiva();
  const supabase = await criarClienteServidor();
  const dataGasto = texto(form, "data") ?? hoje();

  // Lançamento repetido: em novembro/2026 vários gastos entraram duas vezes
  // (o mesmo almoço lançado dias depois, com a grafia trocada). Mesmo valor
  // no mesmo dia, do mesmo piloto, pede confirmação — a descrição não serve
  // de prova porque "ALMOÇO" e "ALMOCO" são o mesmo gasto.
  if (!form.get("mesmo_assim")) {
    const { data: igual } = await supabase
      .from("despesas")
      .select("descricao, data, valor")
      .eq("reembolso_piloto_id", usuario.pilotoId)
      .eq("data", dataGasto)
      .eq("valor", valor)
      .is("deleted_at", null)
      .limit(1);
    if ((igual ?? []).length > 0) {
      const j = igual![0];
      const quanto = `R$ ${Number(j.valor).toFixed(2).replace(".", ",")}`;
      return {
        ok: false,
        duplicado: true,
        mensagem: `Você já lançou "${j.descricao}" de ${quanto} em ${String(j.data).split("-").reverse().join("/")}. Se este é outro gasto, marque abaixo e lance de novo.`,
      };
    }
  }

  const { data: criada, error } = await supabase.from("despesas").insert({
    aeronave_id: aeronave.id,
    data: dataGasto,
    descricao: `REEMBOLSO PILOTO: ${caixaAlta(descricao)}`,
    categoria_id: categoriaId,
    valor,
    comprovante_path: texto(form, "comprovante_path"),
    cidade: caixaAlta(cidade),
    pagador_socio_id: deTodos ? null : socioId,
    criterio: deTodos ? (porHoras ? "POR_HORAS" : "IGUAL") : "DIRETO",
    socio_direto_id: deTodos ? null : socioId,
    reembolso_piloto_id: usuario.pilotoId,
    // Entra valendo: o administrador ajusta a divisão depois, se precisar.
    status: "APROVADA",
    pago_pelos_socios: deTodos,
    ...(vooId ? { rateio_pelo_voo: true, voo_id: vooId } : {}),
    observacao: texto(form, "observacao") ? caixaAlta(texto(form, "observacao")!) : null,
    autor_id: user.id,
  }).select("id").single();
  if (error) return { ok: false, mensagem: /está fechado/.test(error.message) ? error.message : `Falha ao gravar: ${error.message}` };

  // Já vale: avisa só quem tem parte no rateio, cada um com a parte dele.
  // Reembolso de um sócio vai só para ele (antes ia também para o administrador).
  const divisao = vooId ? ", dividido entre os sócios do voo" : deTodos ? (porHoras ? ", dividido pelas horas voadas" : ", dividido em partes iguais") : "";
  const quem = usuario.nome.split(" ")[0].toUpperCase();
  const partes = await partesDoRateio([criada.id as string]);
  await Promise.all(
    [...partes].map(([usuarioId, parte]) => {
      const quanto = Math.abs(parte - valor) < 0.01 ? reais(valor) : `${reais(valor)} (sua parte: ${reais(parte)})`;
      return notificar(
        { usuarios: [usuarioId] },
        {
          titulo: "Reembolso ao piloto",
          corpo: `${quem} pagou ${caixaAlta(descricao)} em ${caixaAlta(cidade)} — ${quanto}${divisao}.`,
          url: "/reembolsos",
          tag: "reembolso",
          whatsapp: { modelo: "reembolso", lacunas: [`${quem} pagou ${caixaAlta(descricao)} em ${caixaAlta(cidade)}${divisao}`, quanto] },
        },
      );
    }),
  );
  revalidar();
  return { ok: true, mensagem: "Lançado e já dividido. Quem vai pagar foi avisado; o administrador pode ajustar a divisão depois." };
}

/**
 * Apaga o reembolso lançado errado (soft-delete, pela RPC): o piloto que
 * lançou, enquanto ninguém marcou pagamento, ou o administrador.
 */
export async function apagarReembolso(id: string): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return { ok: false, mensagem: "Sem sessão." };
  if (!UUID.test(id)) return { ok: false, mensagem: "Reembolso inválido." };
  const supabase = await criarClienteServidor();
  const { error } = await supabase.rpc("apagar_reembolso", { p_despesa: id });
  if (error) return { ok: false, mensagem: error.message };
  revalidar();
  return { ok: true, mensagem: "Apagado." };
}

/** Sócio que deve, piloto (ao receber) ou admin. */
export async function marcarReembolsado(id: string, desfazer = false): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return { ok: false, mensagem: "Sem sessão." };
  if (!UUID.test(id)) return { ok: false, mensagem: "Reembolso inválido." };
  const supabase = await criarClienteServidor();
  const { error } = await supabase.rpc("marcar_reembolsado", { p_despesa: id, p_desfazer: desfazer });
  if (error) return { ok: false, mensagem: error.message.replace(/^.*?(?:ERROR|error):\s*/, "") };
  revalidar();
  return { ok: true, mensagem: desfazer ? "Voltou para pendente." : "Marcado como reembolsado." };
}

/**
 * O reembolso já entra valendo com a divisão que o piloto escolheu; aqui o
 * administrador ajusta depois (um sócio, todos igual, todos pelas horas) e
 * o rateio é refeito na hora.
 */
export async function confirmarReembolso(id: string, criterio: "IGUAL" | "POR_HORAS" | "DIRETO", socio?: string | null): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || usuario.perfil !== "admin") return { ok: false, mensagem: "Só o administrador ajusta a divisão." };
  if (!UUID.test(id)) return { ok: false, mensagem: "Reembolso inválido." };
  if (criterio === "DIRETO" && (!socio || !UUID.test(socio))) return { ok: false, mensagem: "Escolha o sócio." };

  const supabase = await criarClienteServidor();
  const { error } = await supabase.rpc("confirmar_reembolso", { p_despesa: id, p_criterio: criterio, p_socio: criterio === "DIRETO" ? socio : null });
  if (error) return { ok: false, mensagem: error.message.replace(/^.*?(?:ERROR|error):\s*/, "") };

  // Avisa só quem tem parte depois do ajuste (menos o próprio administrador).
  const { data: d } = await supabase.from("despesas").select("descricao, valor").eq("id", id).maybeSingle();
  const partes = await partesDoRateio([id]);
  partes.delete(user.id);
  if (d) {
    const desc = d.descricao.replace(/^REEMBOLSO PILOTO: /, "");
    const como = criterio === "DIRETO" ? ", só para você" : criterio === "POR_HORAS" ? ", dividido pelas horas voadas" : ", dividido em partes iguais";
    await Promise.all(
      [...partes].map(([usuarioId, parte]) => {
        const quanto = Math.abs(parte - Number(d.valor)) < 0.01 ? reais(parte) : `${reais(Number(d.valor))} (sua parte: ${reais(parte)})`;
        return notificar(
          { usuarios: [usuarioId] },
          {
            titulo: "Reembolso ao piloto",
            corpo: `Divisão ajustada: ${desc} — ${quanto}${como}.`,
            url: "/reembolsos",
            tag: "reembolso",
            whatsapp: { modelo: "reembolso", lacunas: [`divisão ajustada pelo administrador: ${desc}${como}`, quanto] },
          },
        );
      }),
    );
  }
  revalidar();
  return { ok: true, mensagem: "Divisão ajustada — o rateio foi refeito." };
}

/** Ajusta a divisão de vários de uma vez; `criterio` nulo mantém o que está. */
export async function confirmarVarios(ids: string[], criterio: "IGUAL" | "POR_HORAS" | "DIRETO" | null, socio?: string | null): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || usuario.perfil !== "admin") return { ok: false, mensagem: "Só o administrador ajusta a divisão." };
  const lista = ids.filter((id) => UUID.test(id));
  if (lista.length === 0) return { ok: false, mensagem: "Escolha ao menos um reembolso." };
  if (criterio === "DIRETO" && (!socio || !UUID.test(socio))) return { ok: false, mensagem: "Escolha o sócio." };

  const supabase = await criarClienteServidor();
  const ajustados: string[] = [];
  let feitos = 0;
  const falhas: string[] = [];
  for (const id of lista) {
    const { error } = await supabase.rpc("confirmar_reembolso", { p_despesa: id, p_criterio: criterio, p_socio: criterio === "DIRETO" ? socio : null });
    if (error) {
      falhas.push(error.message.replace(/^.*?(?:ERROR|error):\s*/, ""));
      continue;
    }
    feitos++;
    ajustados.push(id);
  }
  // Um aviso por sócio com parte nos ajustados, com a soma da parte dele.
  const partes = await partesDoRateio(ajustados);
  partes.delete(user.id);
  const titulo = `${feitos === 1 ? "1 reembolso teve a divisão ajustada" : `${feitos} reembolsos tiveram a divisão ajustada`} pelo administrador`;
  await Promise.all(
    [...partes].map(([usuarioId, parte]) =>
      notificar(
        { usuarios: [usuarioId] },
        {
          titulo: "Reembolso ao piloto",
          corpo: `${titulo} — sua parte: ${reais(parte)}.`,
          url: "/reembolsos",
          tag: "reembolso",
          whatsapp: { modelo: "reembolso", lacunas: [titulo, `sua parte: ${reais(parte)}`] },
        },
      ),
    ),
  );
  revalidar();
  if (feitos === 0) return { ok: false, mensagem: falhas[0] ?? "Nada ajustado." };
  return {
    ok: true,
    mensagem: `${feitos === 1 ? "1 reembolso ajustado" : `${feitos} reembolsos ajustados`}.${falhas.length > 0 ? ` ${falhas.length} falharam: ${falhas[0]}` : ""}`,
  };
}

/** Marca (ou desmarca) que um sócio pagou ao piloto a parte dele. */
export async function marcarPagoDoSocio(socioId: string, desfazer = false, comprovante?: string | null): Promise<Resultado> {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo) return { ok: false, mensagem: "Sem sessão." };
  if (!UUID.test(socioId)) return { ok: false, mensagem: "Sócio inválido." };
  if (usuario.perfil === "socio" && usuario.socioId !== socioId) return { ok: false, mensagem: "Cada sócio marca a própria parte." };

  const supabase = await criarClienteServidor();
  const { data, error } = await supabase.rpc("marcar_reembolso_socio", {
    p_socio: socioId,
    p_despesas: null,
    p_desfazer: desfazer,
    p_comprovante: comprovante ?? null,
  });
  if (error) return { ok: false, mensagem: error.message.replace(/^.*?(?:ERROR|error):\s*/, "") };
  // O piloto fica sabendo na hora de quem entrou o PIX.
  if (!desfazer) {
    const { data: so } = await supabase.from("socios").select("apelido").eq("id", socioId).maybeSingle();
    // Só o piloto que adiantou o dinheiro (antes avisava todos os pilotos).
    const { data: pagos } = await supabase.from("reembolso_pagamentos").select("despesa_id").eq("socio_id", socioId).eq("pago_por", user.id).eq("pago_em", hoje());
    const despesasPagas = (pagos ?? []).map((p) => p.despesa_id as string);
    const { data: credores } = despesasPagas.length
      ? await supabase.from("despesas").select("reembolso_piloto_id").in("id", despesasPagas).not("reembolso_piloto_id", "is", null)
      : { data: [] as { reembolso_piloto_id: string }[] };
    const pilotoIds = [...new Set((credores ?? []).map((c) => c.reembolso_piloto_id as string))];
    const { data: logins } = pilotoIds.length
      ? await supabase.from("pilotos").select("usuario_id").in("id", pilotoIds).not("usuario_id", "is", null)
      : { data: [] as { usuario_id: string }[] };
    const usuariosPiloto = (logins ?? []).map((l) => l.usuario_id as string);
    await notificar(
      usuariosPiloto.length ? { usuarios: usuariosPiloto } : { perfis: ["piloto"] },
      {
        titulo: "Reembolso pago",
        corpo: `${so?.apelido ?? "Um sócio"} marcou o pagamento da parte dele${comprovante ? " e anexou o comprovante" : ""}.`,
        url: "/reembolsos",
        tag: "reembolso",
        whatsapp: { modelo: "reembolso_pago", lacunas: [so?.apelido ?? "Um sócio", comprovante ? "anexado no app" : "não anexado"] },
      },
    );
  }
  revalidar();
  const n = Number(data ?? 0);
  return {
    ok: true,
    mensagem: desfazer ? "Voltou para pendente." : n > 0 ? `${n} ${n === 1 ? "parte marcada" : "partes marcadas"} como paga.` : "Nada pendente para este sócio.",
  };
}
