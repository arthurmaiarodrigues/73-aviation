"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Tabela do MARCA.md: cabeçalho areia-200, linhas marinho-100, hover areia-200,
 * coluna de valor à direita e tabular. Rola na horizontal dentro do próprio
 * contêiner — a página nunca rola de lado.
 *
 * Ordenar (14/12/2026, Arthur: "colocar opção de ordenar em todas as
 * listas"): toque no título da coluna ordena (crescente → decrescente → como
 * veio). A ordem sai do texto que está na tela — data DD/MM/AAAA, R$, horas,
 * litros, % e números no formato brasileiro, senão ordem alfabética —, então
 * vale em toda tabela sem mexer em cada tela. Linha de aviso ("Nenhum…", uma
 * célula só) fica no lugar. `ordenavel={false}` no Cabecalho ou na Tabela
 * desliga.
 */

type Ordem = { coluna: number; sentido: "asc" | "desc" } | null;
type Contexto = { ordem: Ordem; alternar: (coluna: number) => void; ligada: boolean };
const OrdemDaTabela = React.createContext<Contexto>({ ordem: null, alternar: () => {}, ligada: false });

export function Tabela({
  className,
  fixa,
  ordenavel = true,
  ...props
}: React.ComponentProps<"table"> & { fixa?: boolean; ordenavel?: boolean }) {
  const [ordem, setOrdem] = React.useState<Ordem>(null);
  const alternar = React.useCallback(
    (coluna: number) =>
      setOrdem((o) => (!o || o.coluna !== coluna ? { coluna, sentido: "asc" } : o.sentido === "asc" ? { coluna, sentido: "desc" } : null)),
    [],
  );
  const valor = React.useMemo(() => ({ ordem, alternar, ligada: ordenavel }), [ordem, alternar, ordenavel]);
  return (
    <OrdemDaTabela.Provider value={valor}>
      <div className="w-full overflow-x-auto rounded-lg border border-marinho-100 dark:border-marinho-300">
        {/* `fixa` faz o navegador respeitar as larguras declaradas nos <th> em
            vez de esticar a coluna com o texto mais longo. Sem isso, um nome de
            fornecedor grande engole a coluna de descrição. */}
        <table className={cn("w-full border-collapse text-sm", fixa && "table-fixed", className)} {...props} />
      </div>
    </OrdemDaTabela.Provider>
  );
}

export function TabelaCabecalho({ className, ...props }: React.ComponentProps<"thead">) {
  return <thead className={cn("bg-areia-200 dark:bg-marinho-700", className)} {...props} />;
}

/** Coluna "visual" da célula: soma os colSpan das anteriores na mesma linha. */
function colunaDa(celula: HTMLTableCellElement): number {
  let n = 0;
  for (let c = celula.previousElementSibling; c; c = c.previousElementSibling) n += (c as HTMLTableCellElement).colSpan || 1;
  return n;
}

function textoNaColuna(linha: HTMLTableRowElement, coluna: number): string | null {
  let n = 0;
  for (const c of Array.from(linha.cells)) {
    const span = c.colSpan || 1;
    if (coluna >= n && coluna < n + span) return span > 1 ? null : (c.textContent ?? "").replace(/\s+/g, " ").trim();
    n += span;
  }
  return null;
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "14/12/2026", "14/12", "18/09 → 19/09/2026", "outubro de 2026", "OUT/2026" → número comparável (AAAAMMDD). */
function comoData(t: string): number | null {
  const mes = t.toLowerCase().match(/^([a-zç]{3,9})(?:\s+de\s+|\/)(\d{4})/);
  if (mes) {
    const n = MESES.findIndex((nome) => nome.startsWith(mes[1].slice(0, 3)) && (mes[1].length === 3 || nome === mes[1]));
    if (n >= 0) return Number(`${mes[2]}${String(n + 1).padStart(2, "0")}00`);
  }
  const m = t.match(/^(\d{2})\/(\d{2})(?:\/(\d{4}))?/);
  if (!m) return null;
  const ano = m[3] ?? t.match(/\/(\d{4})/)?.[1] ?? "0000";
  return Number(`${ano}${m[2]}${m[1]}`);
}

/** "R$ 1.234,56", "−R$ 12,00", "4,4 h", "34,2 %", "1.170,0", "225 L" → número. */
function comoNumero(t: string): number | null {
  const limpo = t
    .replace(/R\$/g, "")
    .replace(/[−–]/g, "-")
    .replace(/\s*(h|%|L|dias?|voos?)$/i, "")
    .replace(/\s+/g, "");
  if (!/^[-+]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(limpo)) return null;
  return Number(limpo.replace(/\./g, "").replace(",", "."));
}

const VAZIO = new Set(["", "—", "-", "–"]);

export function TabelaCorpo({ children, ...props }: React.ComponentProps<"tbody">) {
  const { ordem } = React.useContext(OrdemDaTabela);
  const ref = React.useRef<HTMLTableSectionElement>(null);
  const itens = React.Children.toArray(children);
  const [sequencia, setSequencia] = React.useState<string[] | null>(null);

  // Lê o texto da coluna nas linhas já desenhadas e decide a ordem. Roda de
  // novo quando a lista muda (filtro, atualização), mantendo a coluna escolhida.
  React.useLayoutEffect(() => {
    if (!ordem || !ref.current) {
      if (sequencia !== null) setSequencia(null);
      return;
    }
    const linhas = Array.from(ref.current.rows).map((tr, i) => ({
      chave: tr.dataset.ordemChave,
      texto: tr.cells.length > 1 ? textoNaColuna(tr, ordem.coluna) : null,
      i,
    }));
    const dados = linhas.filter((l) => l.chave && l.texto !== null);
    const preenchidos = dados.filter((l) => !VAZIO.has(l.texto!));
    const tipo = preenchidos.length && preenchidos.every((l) => comoData(l.texto!) !== null) ? "data" : preenchidos.length && preenchidos.every((l) => comoNumero(l.texto!) !== null) ? "numero" : "texto";
    const valor = (t: string) => (tipo === "data" ? comoData(t)! : tipo === "numero" ? comoNumero(t)! : t);
    const sinal = ordem.sentido === "asc" ? 1 : -1;
    const ordenados = [...dados].sort((a, b) => {
      const va = VAZIO.has(a.texto!), vb = VAZIO.has(b.texto!);
      if (va || vb) return va === vb ? a.i - b.i : va ? 1 : -1; // vazio sempre no fim
      const x = valor(a.texto!), y = valor(b.texto!);
      const c = typeof x === "number" ? x - (y as number) : (x as string).localeCompare(y as string, "pt-BR", { numeric: true, sensitivity: "base" });
      return c !== 0 ? c * sinal : a.i - b.i;
    });
    // linhas sem chave ou de aviso (uma célula) ficam no topo, como vieram
    const fixas = linhas.filter((l) => l.chave && !dados.includes(l));
    const nova = [...fixas, ...ordenados].map((l) => l.chave!);
    if (!sequencia || nova.join("|") !== sequencia.join("|")) setSequencia(nova);
  });

  const marcados = itens.map((filho) =>
    React.isValidElement(filho) && filho.type !== React.Fragment && filho.key !== null
      ? React.cloneElement(filho as React.ReactElement<Record<string, unknown>>, { "data-ordem-chave": String(filho.key) })
      : filho,
  );
  let desenho = marcados;
  if (ordem && sequencia) {
    const porChave = new Map(marcados.map((f) => [React.isValidElement(f) ? String(f.key) : "", f]));
    const usados = new Set(sequencia);
    desenho = [
      ...sequencia.map((k) => porChave.get(k)).filter((f) => f !== undefined),
      ...marcados.filter((f) => !React.isValidElement(f) || !usados.has(String(f.key))),
    ];
  }

  return (
    <tbody ref={ref} {...props}>
      {desenho}
    </tbody>
  );
}

export function TabelaRodape({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      className={cn("border-t-2 border-marinho-100 bg-areia-200 font-semibold dark:border-marinho-300 dark:bg-marinho-700", className)}
      {...props}
    />
  );
}

export function TabelaLinha({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      className={cn(
        "border-b border-marinho-100 last:border-0 hover:bg-areia-200 dark:border-marinho-300 dark:hover:bg-marinho-700",
        className,
      )}
      {...props}
    />
  );
}

/** Texto de um nó React (para saber se o título da coluna é vazio). */
function temTexto(no: React.ReactNode): boolean {
  if (typeof no === "string" || typeof no === "number") return String(no).trim() !== "";
  if (Array.isArray(no)) return no.some(temTexto);
  if (React.isValidElement(no)) return temTexto((no.props as { children?: React.ReactNode }).children);
  return false;
}

export function Cabecalho({
  className,
  numerico,
  ordenavel = true,
  children,
  ...props
}: React.ComponentProps<"th"> & { numerico?: boolean; ordenavel?: boolean }) {
  const { ordem, alternar, ligada } = React.useContext(OrdemDaTabela);
  const ref = React.useRef<HTMLTableCellElement>(null);
  const [coluna, setColuna] = React.useState<number | null>(null);
  React.useLayoutEffect(() => {
    if (ref.current) setColuna(colunaDa(ref.current));
  });
  // só o cabeçalho de uma linha só (títulos de grupo com colSpan não ordenam)
  const pode = ligada && ordenavel && temTexto(children) && !(props.colSpan && props.colSpan > 1);
  const ativa = pode && ordem !== null && coluna !== null && ordem.coluna === coluna;
  const Icone = !ativa ? ArrowUpDown : ordem!.sentido === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      ref={ref}
      scope="col"
      aria-sort={ativa ? (ordem!.sentido === "asc" ? "ascending" : "descending") : undefined}
      className={cn(
        "whitespace-nowrap px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-marinho-300",
        numerico && "text-right",
        className,
      )}
      {...props}
    >
      {pode ? (
        <button
          type="button"
          onClick={() => coluna !== null && alternar(coluna)}
          title="Ordenar por esta coluna"
          className={cn(
            "group inline-flex items-center gap-1 uppercase tracking-wide hover:text-laranja-700",
            numerico && "flex-row-reverse",
            ativa && "text-laranja-700",
          )}
        >
          {children}
          <Icone className={cn("size-3 shrink-0", ativa ? "opacity-100" : "opacity-40 group-hover:opacity-100")} aria-hidden />
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function Celula({ className, numerico, ...props }: React.ComponentProps<"td"> & { numerico?: boolean }) {
  return <td className={cn("px-3 py-2.5", numerico && "text-right tabular whitespace-nowrap", className)} {...props} />;
}
