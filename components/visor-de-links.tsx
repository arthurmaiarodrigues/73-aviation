"use client";

import { useEffect, useRef, useState } from "react";
import { ExternalLink, X } from "lucide-react";

import { ehLinkDeArquivo, tipoDoAnexo, tituloDoAnexo, type TipoAnexo } from "@/lib/visor";

/**
 * O ANEXO ABRE NA MESMA PÁGINA, NO APP INTEIRO.
 *
 * Arthur, 01/12/2026: "abrir anexo na mesma página, como quando clicamos em
 * boleto, assim como foi feito no app da AMR construtora". O app tem vários
 * links de anexo (boleto e comprovante em Contas, nota da despesa, comprovante
 * de aporte, do tanque e do reembolso, foto da anotação, documento da
 * aeronave), todos escritos como link comum para outra aba. Em vez de mexer em
 * cada tela, esta peça fica no fundo do app e escuta o clique: quando o link é
 * de ANEXO, segura a navegação e mostra o arquivo numa janela por cima da
 * tela, com "Outra aba" à mão.
 *
 * No celular: foto abre na janela (o PDF o navegador do celular não mostra
 * dentro da página, então PDF lá segue abrindo como sempre). Ctrl+clique e o
 * botão do meio continuam abrindo outra aba; um link sai da regra com
 * `data-visor="nao"`.
 */

type Aberto = { url: string; titulo: string; tipo: TipoAnexo };

const ARMAZENAMENTO = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").origin;
  } catch {
    return null;
  }
})();

export function VisorDeLinks() {
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const fechar = useRef<HTMLButtonElement>(null);
  const veioDe = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const noClique = (e: MouseEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const alvo = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(alvo instanceof HTMLAnchorElement)) return;
      if (alvo.hasAttribute("download") || alvo.dataset.visor === "nao" || alvo.closest("[data-visor-janela]")) return;
      const origem = window.location.origin;
      if (!ehLinkDeArquivo(alvo.href, origem, ARMAZENAMENTO)) return;

      const tipo = tipoDoAnexo(alvo.href, origem);
      const telaGrande = window.matchMedia("(min-width: 768px)").matches;
      // No celular só a foto: PDF e outros seguem para o leitor do próprio aparelho.
      if (!telaGrande && tipo !== "IMAGEM") return;

      e.preventDefault();
      e.stopPropagation();
      veioDe.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const dito = alvo.dataset.visorTitulo || alvo.title || alvo.getAttribute("aria-label") || alvo.textContent || "";
      setAberto({ url: alvo.href, titulo: tituloDoAnexo(alvo.href, origem, dito), tipo });
    };
    // Na captura: chega antes do clique da linha da tabela e do próprio link.
    document.addEventListener("click", noClique, true);
    return () => document.removeEventListener("click", noClique, true);
  }, []);

  useEffect(() => {
    if (!aberto) return;
    const naTecla = (e: KeyboardEvent) => e.key === "Escape" && setAberto(null);
    window.addEventListener("keydown", naTecla);
    // A tela de trás não rola enquanto o anexo está aberto.
    const rolagem = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    fechar.current?.focus();
    const voltarPara = veioDe.current;
    return () => {
      window.removeEventListener("keydown", naTecla);
      document.body.style.overflow = rolagem;
      voltarPara?.focus?.();
    };
  }, [aberto]);

  if (!aberto) return null;
  return (
    <div
      data-visor-janela
      className="fixed inset-0 z-[70] flex items-center justify-center bg-marinho/70 p-2 sm:p-3 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Ver ${aberto.titulo}`}
      onClick={() => setAberto(null)}
    >
      <div className="flex h-[94dvh] w-full max-w-6xl flex-col overflow-hidden rounded-lg bg-areia shadow-xl dark:bg-marinho-700" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-marinho-100 px-4 py-2 dark:border-marinho-300">
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{aberto.titulo}</span>
          <a href={aberto.url} target="_blank" rel="noreferrer" data-visor="nao" className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-marinho-300 hover:text-laranja-700" title="Abrir em outra aba">
            <ExternalLink className="size-4" aria-hidden />
            Outra aba
          </a>
          <button ref={fechar} type="button" onClick={() => setAberto(null)} className="rounded p-1.5 text-marinho-300 hover:text-laranja-700" aria-label="Fechar">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        {aberto.tipo === "IMAGEM" ? (
          <div className="min-h-0 flex-1 overflow-auto bg-marinho-100/40 p-2 dark:bg-marinho">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={aberto.url} alt={aberto.titulo} className="mx-auto h-auto max-w-full rounded" />
          </div>
        ) : (
          // PDF aparece aqui; o que o navegador não mostra ele baixa, e o quadro fica vazio.
          <iframe src={aberto.url} title={aberto.titulo} className="min-h-0 w-full flex-1 bg-marinho-100/40 dark:bg-marinho" />
        )}
      </div>
    </div>
  );
}
