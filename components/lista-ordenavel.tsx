"use client";

import * as React from "react";
import { ArrowUpDown } from "lucide-react";

import { cn } from "@/lib/utils";
import { Select } from "@/components/ui/select";

/**
 * Lista (`<ul>`) com "Ordenar por" (14/12/2026, Arthur: "colocar opção de
 * ordenar em todas as listas"). As tabelas ordenam pelo título da coluna
 * (components/ui/tabela); as listas de cartões usam esta.
 *
 * Cada `<li>` traz o valor de cada critério num atributo `data-ordem-<chave>`
 * (data em AAAA-MM-DD, número, texto); item sem o atributo (aviso "Nenhum…")
 * fica no fim. A primeira opção é a ordem em que a lista já vem.
 */
export type OpcaoDeOrdem = { chave: string; rotulo: string; sentido?: "asc" | "desc" };

export function ListaOrdenavel({
  opcoes,
  className,
  children,
}: {
  opcoes: OpcaoDeOrdem[];
  className?: string;
  children: React.ReactNode;
}) {
  const [escolha, setEscolha] = React.useState(0);
  const itens = React.Children.toArray(children);
  const opcao = opcoes[escolha];

  let desenho = itens;
  if (escolha > 0 && opcao) {
    const valor = (f: React.ReactNode): string | undefined => {
      if (!React.isValidElement(f)) return undefined;
      const v = (f.props as Record<string, unknown>)[`data-ordem-${opcao.chave}`];
      return v === undefined || v === null || v === "" ? undefined : String(v);
    };
    const com = itens.map((f, i) => ({ f, i, v: valor(f) }));
    const sinal = opcao.sentido === "desc" ? -1 : 1;
    const ordenados = com
      .filter((x) => x.v !== undefined)
      .sort((a, b) => {
        const na = Number(a.v), nb = Number(b.v);
        const c = Number.isFinite(na) && Number.isFinite(nb) ? na - nb : a.v!.localeCompare(b.v!, "pt-BR", { numeric: true, sensitivity: "base" });
        return c !== 0 ? c * sinal : a.i - b.i;
      });
    desenho = [...ordenados, ...com.filter((x) => x.v === undefined)].map((x) => x.f);
  }

  return (
    <div className="space-y-2">
      {itens.length > 2 && opcoes.length > 1 && (
        <label className="flex items-center gap-2 text-xs text-marinho-300">
          <ArrowUpDown className="size-3.5" aria-hidden />
          Ordenar por
          <Select value={escolha} onChange={(e) => setEscolha(Number(e.target.value))} className="h-8 w-auto py-1 text-xs" aria-label="Ordenar por">
            {opcoes.map((o, i) => (
              <option key={o.chave + i} value={i}>
                {o.rotulo}
              </option>
            ))}
          </Select>
        </label>
      )}
      <ul className={cn(className)}>{desenho}</ul>
    </div>
  );
}
