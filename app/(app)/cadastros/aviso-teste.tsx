"use client";

import { useState, useTransition } from "react";
import { Loader2, Send } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { mandarAvisoDeTeste, mandarWhatsappDeTeste, type Resultado } from "./acoes";

/** WhatsApp de teste para um login da lista (admin). */
export function BotaoTesteWhatsapp({ id }: { id: string }) {
  const [pendente, iniciar] = useTransition();
  const [resultado, setResultado] = useState<Resultado | null>(null);
  return (
    <span className="block">
      <button
        type="button"
        disabled={pendente}
        className="inline-flex items-center gap-1 text-xs text-laranja underline-offset-2 hover:underline disabled:opacity-50"
        onClick={() => iniciar(async () => setResultado(await mandarWhatsappDeTeste(id)))}
      >
        {pendente ? <Loader2 className="size-3 animate-spin" /> : <Send className="size-3" />}
        testar WhatsApp
      </button>
      {resultado && <span className={cn("block text-xs", resultado.ok ? "text-ok" : "text-erro")}>{resultado.mensagem}</span>}
    </span>
  );
}

/** Confere os avisos: manda um para quem está logado agora. */
export function AvisoDeTeste() {
  const [pendente, iniciar] = useTransition();
  const [resultado, setResultado] = useState<Resultado | null>(null);

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="fantasma" disabled={pendente} onClick={() => iniciar(async () => setResultado(await mandarAvisoDeTeste()))}>
        {pendente ? <Loader2 className="animate-spin" /> : <Send className="size-4" />}
        Mandar um aviso de teste para mim
      </Button>
      {resultado && <span className={cn("text-xs", resultado.ok ? "text-ok" : "text-erro")}>{resultado.mensagem}</span>}
    </div>
  );
}
