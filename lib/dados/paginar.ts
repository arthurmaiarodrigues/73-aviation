import "server-only";

/**
 * TODAS AS LINHAS, DE MIL EM MIL (revisão de 01/12/2026).
 *
 * O Supabase devolve no máximo 1.000 linhas por consulta, mesmo com
 * `.limit(5000)`, e corta em silêncio: o saldo do caixa, o extrato e as
 * exportações passariam a somar só uma parte quando o app tiver mais de mil
 * lançamentos. A consulta precisa de uma ordem estável (o `order` dela).
 *
 * Recebe a consulta já montada (com filtros e ordem) e a busca página a
 * página com `.range`, até `maximo` linhas.
 */
type Pagina<T> = { range(de: number, ate: number): PromiseLike<{ data: T[] | null; error: { message: string } | null }> };

export async function emPaginas<T>(consulta: Pagina<T>, maximo = 100_000, rotulo = "Consulta"): Promise<T[]> {
  const todas: T[] = [];
  for (let de = 0; de < maximo; de += 1000) {
    const ate = Math.min(de + 999, maximo - 1);
    const { data, error } = await consulta.range(de, ate);
    if (error) throw new Error(`${rotulo}: ${error.message}`);
    const linhas = data ?? [];
    todas.push(...linhas);
    if (linhas.length < ate - de + 1) break;
  }
  return todas;
}
