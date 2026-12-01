"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { trabalhosEmAndamento } from "@/lib/upload-cliente";

/**
 * NÃO SALVA COM A FOTO AINDA SUBINDO (revisão de 01/12/2026).
 *
 * Fica no fundo do app. Enquanto um arquivo sobe ou a IA lê uma foto
 * (`acompanhar`, em lib/upload-cliente), segura o envio de qualquer
 * formulário — escuta na captura do documento, antes do React — e mostra
 * uma faixa "Aguarde: a foto ainda está subindo". Assim que termina, o
 * botão volta a valer.
 */
export function GuardaDeEnvio() {
  const [ativos, setAtivos] = useState(0);
  const [segurou, setSegurou] = useState(false);

  useEffect(() => {
    const mudou = (e: Event) => {
      const n = (e as CustomEvent<number>).detail ?? trabalhosEmAndamento();
      setAtivos(n);
      if (n === 0) setSegurou(false);
    };
    const enviar = (e: SubmitEvent) => {
      if (trabalhosEmAndamento() === 0) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setSegurou(true);
    };
    window.addEventListener("trabalho-arquivo", mudou);
    document.addEventListener("submit", enviar, true);
    return () => {
      window.removeEventListener("trabalho-arquivo", mudou);
      document.removeEventListener("submit", enviar, true);
    };
  }, []);

  if (!segurou || ativos === 0) return null;
  return (
    <div role="status" className="fixed inset-x-0 bottom-20 z-50 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-2 rounded-lg bg-marinho px-4 py-3 text-sm font-semibold text-areia shadow-lg print:hidden">
      <Loader2 className="size-4 animate-spin" />
      Aguarde: o arquivo ainda está subindo. Toque em salvar de novo quando terminar.
    </div>
  );
}
