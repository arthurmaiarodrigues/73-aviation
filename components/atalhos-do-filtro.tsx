"use client";

import { useRef } from "react";

import { cn } from "@/lib/utils";

export type AtalhoDoFiltro = { rotulo: string; de: string; ate: string };

/**
 * Atalhos de período na barra de filtros (06/12/2026, Arthur: "coloca os
 * atalhos de período também nos filtros das telas"). Preenchem o De/Até do
 * próprio formulário e filtram na hora — os outros filtros da barra seguem
 * como estão. Um campo "mês" (Voos) é limpo, porque ele manda sobre De/Até.
 */
export function AtalhosDoFiltro({ atalhos, de, ate }: { atalhos: AtalhoDoFiltro[]; de?: string; ate?: string }) {
  const raiz = useRef<HTMLDivElement>(null);
  if (atalhos.length === 0) return null;

  function aplicar(a: AtalhoDoFiltro) {
    const form = raiz.current?.closest("form");
    if (!form) return;
    const campo = (nome: string) => form.elements.namedItem(nome) as HTMLInputElement | null;
    const cDe = campo("de");
    const cAte = campo("ate");
    if (!cDe || !cAte) return;
    cDe.value = a.de;
    cAte.value = a.ate;
    const mes = campo("mes");
    if (mes) mes.value = "";
    form.requestSubmit();
  }

  return (
    <div ref={raiz} className="flex w-full flex-wrap items-center gap-1.5 text-xs">
      <span className="text-marinho-300">Atalhos:</span>
      {atalhos.map((a) => {
        const marcado = de === a.de && ate === a.ate;
        return (
          <button
            key={a.rotulo}
            type="button"
            onClick={() => aplicar(a)}
            className={cn("rounded border px-2 py-1", marcado ? "border-laranja bg-laranja/10 font-semibold" : "border-marinho-100 hover:border-laranja dark:border-marinho-300")}
          >
            {a.rotulo}
          </button>
        );
      })}
    </div>
  );
}
