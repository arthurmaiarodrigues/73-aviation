/**
 * O que o visor do app abre por cima da tela — a regra, sem tela.
 *
 * Todo anexo do app (boleto, nota, comprovante, foto do horímetro, anotação,
 * documento da aeronave) é entregue por link assinado do armazenamento do
 * Supabase. Só link assinado DESTE projeto abre na janela: um endereço de
 * outro site com o mesmo caminho abriria a página de terceiros dentro do app.
 * Link com `download` é pedido de baixar, não de ver. Mesmo padrão do app da
 * AMR Obras (components/visor-de-links.tsx de lá).
 */

export type TipoAnexo = "IMAGEM" | "PDF" | "OUTRO";

function endereco(link: string, origemDoApp: string): URL | null {
  try {
    const url = new URL(link, origemDoApp);
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "blob:" ? url : null;
  } catch {
    return null;
  }
}

export function ehLinkDeArquivo(link: string, origemDoApp: string, origemDoArmazenamento?: string | null): boolean {
  if (link.startsWith(`blob:${origemDoApp}/`)) return true;
  const url = endereco(link, origemDoApp);
  if (!url || url.searchParams.has("download")) return false;
  if (!origemDoArmazenamento || url.origin !== origemDoArmazenamento) return false;
  return /\/storage\/v1\/object\/(sign|public)\//.test(url.pathname);
}

/** Pelo nome do arquivo no caminho do link. */
export function tipoDoAnexo(link: string, origemDoApp: string): TipoAnexo {
  const url = endereco(link, origemDoApp);
  const nome = decodeURIComponent(url?.pathname ?? "").toLowerCase();
  if (/\.(jpe?g|png|webp|gif|heic|heif|avif)$/.test(nome)) return "IMAGEM";
  if (nome.endsWith(".pdf")) return "PDF";
  return "OUTRO";
}

/** O título da janela: o nome do arquivo, sem a pasta e sem a extensão. */
export function tituloDoAnexo(link: string, origemDoApp: string, texto: string): string {
  const dito = texto.replace(/\s+/g, " ").trim().replace(/^(abrir|ver|visualizar)\s+(o |a |os |as )?/i, "");
  if (dito.length >= 3) return (dito.charAt(0).toUpperCase() + dito.slice(1)).slice(0, 120);
  const url = endereco(link, origemDoApp);
  const nome = decodeURIComponent(url?.pathname.split("/").pop() ?? "").replace(/\.[a-z0-9]+$/i, "");
  return nome || "Anexo";
}
