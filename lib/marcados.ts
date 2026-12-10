/** Filtro de marcar um ou mais (caixas de `components/marcar-varios.tsx`): a URL repete o nome (?socio=A&socio=B). */
export function marcadosDaUrl(daUrl: string | string[] | null | undefined): string[] {
  return [...new Set([daUrl ?? []].flat().filter(Boolean))];
}

/** "ARTHUR", "ARTHUR e CAETANO", "ARTHUR, CAETANO e MARCELINO". */
export function emLista(nomes: string[]): string {
  return nomes.length < 2 ? (nomes[0] ?? "") : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Só id de verdade: estes textos vão crus para o "or" do banco. */
export const soIds = (marcados: string[]) => marcados.filter((m) => UUID.test(m));
