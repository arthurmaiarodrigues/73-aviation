"use client";

import { useRef, useState, type ReactNode } from "react";
import { Camera, FileUp, Loader2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ATRIBUTO_ZONA, ColarArquivo, nomear, serve, temArquivo, tiposAceitos } from "@/components/anexar-arquivo";
import { cn } from "@/lib/utils";

/**
 * A área de arquivo do app da AMR (Lançar nota / Contas a pagar), trazida
 * para cá em 06/12/2026 — Arthur: "nos lugares que têm upload de arquivo,
 * faça igual funciona no aplicativo da AMR, com a opção de copiar e colar ou
 * de arrastar o arquivo".
 *
 * Quatro portas no mesmo desenho: arrastar para a área (ou para qualquer
 * ponto da tela), "Escolher arquivo", "Tirar foto" e colar o print com
 * Ctrl+V. Todas chamam o MESMO `onArquivo` da tela — leitura, envio e
 * mensagens continuam sendo de cada formulário. Depois que há arquivo, a
 * área encolhe (`compacta`) e segue aceitando a troca.
 *
 * `local`: para telas com mais de uma área ao mesmo tempo (uma linha por
 * sócio) — o colar vale só com a área focada e o arrastar só em cima dela.
 */
export function ZonaDeArquivo({
  titulo,
  detalhe,
  rodape,
  onArquivo,
  ocupado = false,
  textoOcupado = "Enviando…",
  compacta = false,
  aceita = "image/*,application/pdf",
  local = false,
  semCamera = false,
  className,
  children,
}: {
  titulo: ReactNode;
  detalhe?: ReactNode;
  rodape?: ReactNode;
  onArquivo: (arquivo: File) => void;
  /** Enviando ou lendo: a área não aceita outro arquivo enquanto isso. */
  ocupado?: boolean;
  textoOcupado?: string;
  /** Já há arquivo: a área encolhe para não empurrar o formulário. */
  compacta?: boolean;
  aceita?: string;
  local?: boolean;
  /** Sem o botão "Tirar foto" (o arquivo esperado é PDF, ou não cabe foto). */
  semCamera?: boolean;
  className?: string;
  /** O que a tela mostra embaixo: "anexado", leitura, erro. */
  children?: ReactNode;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [sobre, setSobre] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const aceitaFoto = aceita.includes("image");

  function entregar(lista: FileList | File[] | null | undefined) {
    const arquivo = lista ? [...lista][0] : undefined;
    if (entrada.current) entrada.current.value = "";
    if (camera.current) camera.current.value = "";
    if (!arquivo || ocupado) return;
    if (!serve(arquivo, aceita)) {
      setAviso(`Esse arquivo não serve aqui — use ${tiposAceitos(aceita)}.`);
      return;
    }
    setAviso(null);
    onArquivo(nomear(arquivo));
  }

  const comoColar = local ? "clique aqui e cole um print (Ctrl+V)" : "cole um print (Ctrl+V)";

  return (
    <div className={cn("space-y-2", className)}>
      {/* Fora da área: soltar em qualquer ponto da tela e colar com o foco onde for. */}
      {!local && <ColarArquivo onArquivo={onArquivo} desativado={ocupado} aceita={aceita} semDica />}
      <div
        {...{ [ATRIBUTO_ZONA]: "" }}
        tabIndex={local ? 0 : -1}
        onDragOver={(e) => {
          if (!temArquivo(e.dataTransfer) || ocupado) return;
          e.preventDefault();
          setSobre(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSobre(false);
        }}
        onDrop={(e) => {
          if (!temArquivo(e.dataTransfer)) return;
          e.preventDefault();
          setSobre(false);
          entregar(e.dataTransfer.files);
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length === 0) return;
          e.preventDefault();
          entregar(e.clipboardData.files);
        }}
        className={cn(
          "rounded-lg border-2 border-dashed text-center outline-none transition-colors focus-visible:border-laranja",
          compacta ? "p-3" : "p-5 sm:p-8",
          sobre ? "border-laranja bg-laranja/10" : "border-marinho-100 dark:border-marinho-300",
        )}
      >
        {ocupado ? (
          <Loader2 className={cn("mx-auto animate-spin text-marinho-300", compacta ? "size-5" : "size-8")} aria-hidden />
        ) : (
          // No celular o desenho some: a área não pode empurrar o formulário uma tela para baixo.
          !compacta && <FileUp className="mx-auto size-8 text-marinho-300 max-sm:hidden" aria-hidden />
        )}
        <p className={cn("font-medium", compacta ? "text-xs" : "text-sm sm:mt-3", ocupado && compacta && "mt-1")}>
          {ocupado ? textoOcupado : titulo}
        </p>
        {!ocupado && !compacta && (
          <p className="mt-1 text-xs text-marinho-300">
            {detalhe ?? `${aceita.includes("pdf") ? "PDF, JPG ou PNG" : "JPG ou PNG"}${local ? ` · para colar, ${comoColar}` : ""}`}
          </p>
        )}

        <div className={cn("flex flex-wrap justify-center gap-2", compacta ? "mt-2" : "mt-3 sm:mt-5")}>
          <Button type="button" variant="secundario" size={compacta ? "pequeno" : undefined} disabled={ocupado} onClick={() => entrada.current?.click()}>
            <Upload aria-hidden />
            {compacta ? "Trocar arquivo" : "Escolher arquivo"}
          </Button>
          {aceitaFoto && !semCamera && (
            <Button type="button" variant="secundario" size={compacta ? "pequeno" : undefined} disabled={ocupado} onClick={() => camera.current?.click()}>
              <Camera aria-hidden />
              Tirar foto
            </Button>
          )}
        </div>
        {rodape && !compacta && <p className="mt-2 text-xs text-marinho-300 max-sm:hidden">{rodape}</p>}

        {/* Sem capture: no celular abre câmera, galeria e arquivos. */}
        <input ref={entrada} type="file" accept={aceita} className="sr-only" tabIndex={-1} onChange={(e) => entregar(e.target.files)} />
        <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} onChange={(e) => entregar(e.target.files)} />
      </div>
      {aviso && <p className="text-xs text-erro">{aviso}</p>}
      {children}
    </div>
  );
}
