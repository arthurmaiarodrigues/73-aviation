"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Loader2, Mail } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alerta } from "@/components/ui/alerta";
import { pedirRedefinicao, type EstadoEsqueci } from "@/app/login/acoes";

const INICIAL: EstadoEsqueci = { erro: null, enviado: false };

function BotaoEnviar() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="campo" disabled={pending}>
      {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Mail aria-hidden />}
      {pending ? "Enviando…" : "Mandar o link"}
    </Button>
  );
}

export function FormularioEsqueci() {
  const [estado, acao] = useActionState(pedirRedefinicao, INICIAL);

  if (estado.enviado) {
    return (
      <div className="mt-8 space-y-4">
        <Alerta tom="ok">
          Se esse e-mail estiver cadastrado, o link para criar a senha nova chega em alguns minutos. Olhe também
          a caixa de spam. O link vale por algumas horas e só funciona uma vez.
        </Alerta>
        <Button asChild variant="secundario">
          <a href="/login">Voltar para o login</a>
        </Button>
      </div>
    );
  }

  return (
    <form action={acao} className="mt-8 space-y-5">
      <div className="space-y-1.5">
        <Label htmlFor="email">E-mail</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          required
          autoFocus
          placeholder="seu@email.com"
        />
      </div>
      {estado.erro && <Alerta tom="erro">{estado.erro}</Alerta>}
      <BotaoEnviar />
      <p className="text-xs text-marinho-300">
        Lembrou?{" "}
        <a href="/login" className="text-laranja-700 hover:underline">
          Voltar para o login
        </a>
      </p>
    </form>
  );
}
