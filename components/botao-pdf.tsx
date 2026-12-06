"use client";

import { useState } from "react";
import { Download, FileText, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { baixarPdf } from "@/lib/baixar-pdf";

/**
 * O botão PDF ao lado do Excel (06/12/2026, Arthur: "coloca o período também
 * nas exportações em PDF"). Pede a mesma rota do Excel com `formato=pdf` —
 * os filtros e o período da tela vão junto e saem escritos no cabeçalho do
 * papel. Baixa sem sair da tela; recusa ou "páginas demais" aparecem embaixo.
 */
/** Excel e PDF juntos, para os cabeçalhos das telas que não têm barra de filtros. */
export function BotoesExportar({ href, className }: { href: string; className?: string }) {
  return (
    <span className={`inline-flex flex-wrap items-center gap-2 ${className ?? ""}`}>
      <Button asChild variant="secundario">
        <a href={href} data-visor="nao">
          <Download aria-hidden /> Excel
        </a>
      </Button>
      <BotaoPdf href={href} />
    </span>
  );
}

export function BotaoPdf({ href, rotulo = "PDF" }: { href: string; rotulo?: string }) {
  const [gerando, setGerando] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; podeInsistir: boolean } | null>(null);

  async function pedir(insistir = false) {
    setGerando(true);
    setAviso(null);
    const r = await baixarPdf(`${href}${href.includes("?") ? "&" : "?"}formato=pdf`, insistir);
    setGerando(false);
    if (!r.ok) setAviso({ texto: r.texto, podeInsistir: r.podeInsistir });
  }

  return (
    <span className="inline-flex">
      <Button type="button" variant="secundario" onClick={() => pedir()} disabled={gerando}>
        {gerando ? <Loader2 className="animate-spin" aria-hidden /> : <FileText aria-hidden />} {rotulo}
      </Button>
      {aviso ? (
        <span role="alert" className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded border border-erro/40 bg-areia p-3 text-left text-sm shadow-lg dark:bg-marinho-700">
          {aviso.texto}
          {aviso.podeInsistir ? (
            <button type="button" className="ml-2 font-semibold text-laranja-700 underline" onClick={() => pedir(true)}>
              gerar assim mesmo
            </button>
          ) : null}
          <button type="button" className="ml-2 text-marinho-300 underline" onClick={() => setAviso(null)}>
            fechar
          </button>
        </span>
      ) : null}
    </span>
  );
}
