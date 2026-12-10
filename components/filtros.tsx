import Link from "next/link";
import { Download, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { BotaoPdf } from "@/components/botao-pdf";
import { CampoVarios, type OpcaoDeMarcar } from "@/components/marcar-varios";
import { AtalhosDoFiltro, type AtalhoDoFiltro } from "@/components/atalhos-do-filtro";

export type OpcaoFiltro = { valor: string; rotulo: string };

export type CampoFiltro =
  | { nome: string; rotulo: string; tipo: "select"; opcoes: OpcaoFiltro[]; valor?: string }
  /** Caixas de marcar um ou mais, na largura toda; a URL repete o nome. `todos` = rótulo de nenhuma marcada. */
  | { nome: string; rotulo: string; tipo: "varios"; opcoes: OpcaoDeMarcar[]; todos: string; /** O que "todos" manda na URL, quando nada na URL quer dizer outra coisa. */ valorTodos?: string; valores: string[] }
  | { nome: string; rotulo: string; tipo: "date" | "month" | "text"; valor?: string; dica?: string };

/** Barra de filtros GET: a URL é o estado — dá para mandar o link por WhatsApp. */
/** `atalhos`: Trimestre, Ano, ciclos das revisões — preenchem o De/Até (campos `de` e `ate`) e filtram. */
export function Filtros({ campos, hrefExportar, hrefLimpar, atalhos = [] }: { campos: CampoFiltro[]; hrefExportar?: string; hrefLimpar: string; atalhos?: AtalhoDoFiltro[] }) {
  const valor = (nome: string) => {
    const c = campos.find((x) => x.nome === nome);
    return c && c.tipo !== "varios" ? c.valor : undefined;
  };
  const comDatas = campos.some((c) => c.nome === "de") && campos.some((c) => c.nome === "ate");
  return (
    <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-marinho-100 bg-areia-200 p-4 dark:border-marinho-300 dark:bg-marinho-700">
      {campos.map((c) => c.tipo === "varios" ? (
        <fieldset key={c.nome} className="w-full">
          <legend className="mb-1 text-xs font-medium">{c.rotulo}</legend>
          <CampoVarios key={c.valores.join()} nome={c.nome} opcoes={c.opcoes} todos={c.todos} valorTodos={c.valorTodos} inicial={c.valores} />
        </fieldset>
      ) : (
        <div key={c.nome} className="min-w-36 flex-1 space-y-1">
          <Label htmlFor={`f-${c.nome}`} className="text-xs">
            {c.rotulo}
          </Label>
          {c.tipo === "select" ? (
            <Select id={`f-${c.nome}`} name={c.nome} defaultValue={c.valor ?? ""}>
              <option value="">Todos</option>
              {c.opcoes.map((o) => (
                <option key={o.valor} value={o.valor}>
                  {o.rotulo}
                </option>
              ))}
            </Select>
          ) : (
            <Input id={`f-${c.nome}`} name={c.nome} type={c.tipo} defaultValue={c.valor ?? ""} placeholder={c.tipo === "text" ? (c.dica ?? "") : undefined} />
          )}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secundario">
          <Search /> Filtrar
        </Button>
        <Button asChild variant="fantasma">
          <Link href={hrefLimpar}>Limpar</Link>
        </Button>
        {hrefExportar && (
          <>
            <Button asChild variant="secundario">
              <a href={hrefExportar} data-visor="nao">
                <Download /> Excel
              </a>
            </Button>
            <BotaoPdf href={hrefExportar} />
          </>
        )}
      </div>
      {comDatas && atalhos.length > 0 ? <AtalhosDoFiltro atalhos={atalhos} de={valor("de")} ate={valor("ate")} /> : null}
    </form>
  );
}
