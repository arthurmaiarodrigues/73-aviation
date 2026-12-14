"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Paperclip } from "lucide-react";

import { ZonaDeArquivo } from "@/components/zona-de-arquivo";
import { Button } from "@/components/ui/button";
import { enviarArquivo } from "@/lib/upload-cliente";
import { anexarPagamento } from "../acoes";

/**
 * Comprovante do PAGAMENTO da despesa (v54) — PIX, TED, boleto pago. Fica ao
 * lado da nota; anexar, trocar ou tirar sem abrir a edição da despesa.
 */
export function PagamentoDaDespesa({
  despesaId,
  url,
  anexadoEm,
  podeAnexar,
  podeTirar,
}: {
  despesaId: string;
  url: string | null;
  anexadoEm: string | null;
  podeAnexar: boolean;
  podeTirar: boolean;
}) {
  const router = useRouter();
  const [enviando, setEnviando] = useState(false);
  const [mensagem, setMensagem] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pendente, iniciar] = useTransition();
  const [trocando, setTrocando] = useState(false);

  async function tratar(arquivo: File) {
    setMensagem(null);
    setEnviando(true);
    const r = await enviarArquivo(arquivo, "comprovantes", "PAGAMENTO - DESPESA");
    setEnviando(false);
    if (!r.ok) return setMensagem({ ok: false, texto: r.mensagem });
    iniciar(async () => {
      const g = await anexarPagamento(despesaId, r.caminho);
      setMensagem({ ok: g.ok, texto: g.mensagem });
      if (g.ok) {
        setTrocando(false);
        router.refresh();
      }
    });
  }

  function tirar() {
    if (!window.confirm("Tirar o comprovante de pagamento desta despesa? O arquivo deixa de aparecer aqui.")) return;
    iniciar(async () => {
      const g = await anexarPagamento(despesaId, null);
      setMensagem({ ok: g.ok, texto: g.mensagem });
      if (g.ok) router.refresh();
    });
  }

  const quando = anexadoEm ? new Date(anexadoEm).toLocaleDateString("pt-BR", { timeZone: "America/Bahia" }) : null;

  return (
    <div className="space-y-2">
      {url ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 font-semibold text-laranja-700 hover:underline">
            <Paperclip className="size-4" /> Abrir comprovante de pagamento
          </a>
          {quando && <span className="text-xs text-marinho-300">anexado em {quando}</span>}
          {podeAnexar && !trocando && (
            <Button type="button" variant="fantasma" size="pequeno" onClick={() => setTrocando(true)} disabled={pendente}>
              trocar
            </Button>
          )}
          {podeTirar && (
            <Button type="button" variant="fantasma" size="pequeno" onClick={tirar} disabled={pendente}>
              tirar
            </Button>
          )}
        </div>
      ) : (
        !podeAnexar && <p className="text-sm text-marinho-300">Sem comprovante de pagamento.</p>
      )}
      {podeAnexar && (!url || trocando) && (
        <ZonaDeArquivo
          onArquivo={tratar}
          ocupado={enviando || pendente}
          textoOcupado={enviando ? "Enviando…" : "Gravando…"}
          local
          titulo={url ? "Arraste o novo comprovante de pagamento, escolha ou cole (Ctrl+V)" : "Anexe o comprovante de pagamento (PIX, TED, boleto pago): arraste, escolha ou cole (Ctrl+V)"}
        />
      )}
      {mensagem && <p className={mensagem.ok ? "text-xs text-ok" : "text-xs text-erro"}>{mensagem.texto}</p>}
    </div>
  );
}
