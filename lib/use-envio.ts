"use client";

import { useActionState, useTransition, type FormEvent } from "react";

/**
 * ENVIO QUE NÃO APAGA O QUE FOI DIGITADO (revisão de 01/12/2026).
 *
 * Com `<form action={acao}>`, o React 19 limpa os campos do formulário depois
 * de cada envio — inclusive quando o servidor RECUSA. O piloto marcava "é
 * outro gasto, pode lançar" e o valor já tinha sumido; a reserva recusada
 * voltava as datas para hoje. Aqui o envio vai pelo `onSubmit`, que o React
 * não limpa: o mesmo `useActionState`, com o `pendente` para o botão.
 */
export function useEnvioSemLimpar<S>(acao: (estado: Awaited<S>, form: FormData) => S | Promise<S>, inicial: Awaited<S>) {
  const [estado, despachar, pendente] = useActionState<S, FormData>(acao, inicial);
  const [, iniciar] = useTransition();
  function aoEnviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formulario = e.currentTarget;
    const botao = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    let dados: FormData;
    try {
      dados = botao ? new FormData(formulario, botao) : new FormData(formulario);
    } catch {
      dados = new FormData(formulario);
    }
    iniciar(() => despachar(dados));
  }
  return [estado, aoEnviar, pendente] as const;
}
