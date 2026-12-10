"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";

export type OpcaoDeMarcar = { valor: string; rotulo: string; /** Não combina com as outras (ex.: só a sociedade). */ sozinha?: boolean };

/**
 * Caixas de marcar um ou mais (10/12/2026, sócios na janela Exportar e no
 * filtro de Voos). Nenhuma marcada = "Todos". Com `nome`, cada marcada vai no
 * formulário com o mesmo nome repetido (?socio=A&socio=B).
 */
export function MarcarVarios({ opcoes, todos, valorTodos, valor, aoMudar, nome }: { opcoes: OpcaoDeMarcar[]; todos: string; valorTodos?: string; valor: string[]; aoMudar: (v: string[]) => void; nome?: string }) {
  const sozinhas = new Set(opcoes.filter((o) => o.sozinha).map((o) => o.valor));
  function alternar(o: OpcaoDeMarcar) {
    if (valor.includes(o.valor)) aoMudar(valor.filter((v) => v !== o.valor));
    else if (o.sozinha) aoMudar([o.valor]);
    else aoMudar([...valor.filter((v) => !sozinhas.has(v)), o.valor]);
  }
  const caixa = (marcada: boolean) => cn("cursor-pointer rounded border px-3 py-2 text-sm", marcada ? "border-laranja bg-laranja/5 font-medium" : "border-marinho-100 dark:border-marinho-300");
  return (
    <div className="flex flex-wrap gap-2">
      <label className={caixa(valor.length === 0)}>
        <input type="checkbox" className="mr-2" name={valorTodos ? nome : undefined} value={valorTodos} checked={valor.length === 0} onChange={() => aoMudar([])} />
        {todos}
      </label>
      {opcoes.map((o) => (
        <label key={o.valor} className={caixa(valor.includes(o.valor))}>
          <input type="checkbox" className="mr-2" name={nome} value={o.valor} checked={valor.includes(o.valor)} onChange={() => alternar(o)} />
          {o.rotulo}
        </label>
      ))}
    </div>
  );
}

/** As mesmas caixas dentro de um formulário GET (barra de filtros). */
export function CampoVarios({ inicial, ...resto }: { opcoes: OpcaoDeMarcar[]; todos: string; valorTodos?: string; nome: string; inicial: string[] }) {
  const [valor, setValor] = useState(inicial);
  return <MarcarVarios {...resto} valor={valor} aoMudar={setValor} />;
}
