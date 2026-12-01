"use client";

import { prepararUpload, type Bucket } from "@/lib/arquivos";
import { criarClienteNavegador } from "@/lib/supabase/client";
import { prepararImagem } from "@/lib/imagem-cliente";

/**
 * TRABALHO COM ARQUIVO EM ANDAMENTO (revisão de 01/12/2026).
 *
 * Com sinal fraco, dava para tocar "Salvar" enquanto a foto do horímetro (ou
 * o comprovante) ainda subia, ou enquanto a leitura da IA ainda preenchia os
 * campos: o voo ia sem foto e a despesa sem nota. Todo envio e toda leitura
 * passam por `acompanhar`, e o `GuardaDeEnvio` (no layout do app) segura o
 * envio de qualquer formulário enquanto houver algum em andamento.
 */
let emAndamento = 0;

export function trabalhosEmAndamento(): number {
  return emAndamento;
}

function avisar() {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("trabalho-arquivo", { detail: emAndamento }));
}

export async function acompanhar<T>(promessa: Promise<T>): Promise<T> {
  emAndamento += 1;
  avisar();
  try {
    return await promessa;
  } finally {
    emAndamento = Math.max(0, emAndamento - 1);
    avisar();
  }
}

const SEM_SINAL = "Sem sinal: o arquivo não subiu. Tente de novo quando a internet voltar (ou digite os dados à mão).";

/**
 * Sobe um arquivo do navegador para o Storage e devolve o caminho gravado.
 * Foto é reduzida antes; PDF vai como está. Falha de rede vira mensagem —
 * antes o erro escapava e a tela ficava em "Enviando…" para sempre.
 */
export async function enviarArquivo(arquivo: File, bucket: Bucket, rotulo: string): Promise<{ ok: true; caminho: string } | { ok: false; mensagem: string }> {
  return acompanhar(
    (async (): Promise<{ ok: true; caminho: string } | { ok: false; mensagem: string }> => {
      try {
        const { dados, tipo } = await prepararImagem(arquivo);

        const preparado = await prepararUpload({ bucket, tipo, tamanho: dados.size, rotulo });
        if (!preparado.ok) return preparado;

        const supabase = criarClienteNavegador();
        const { error } = await supabase.storage
          .from(bucket)
          .uploadToSignedUrl(preparado.caminho, preparado.token, dados, { contentType: tipo, upsert: false });
        if (error) return { ok: false, mensagem: /fetch|network/i.test(error.message) ? SEM_SINAL : `Falha no envio: ${error.message}` };

        return { ok: true, caminho: preparado.caminho };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { ok: false, mensagem: /fetch|network|load failed/i.test(msg) || (typeof navigator !== "undefined" && !navigator.onLine) ? SEM_SINAL : `Falha no envio: ${msg}` };
      }
    })(),
  );
}
