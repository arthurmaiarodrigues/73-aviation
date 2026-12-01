import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { exigirValores } from "@/lib/perfil";
import { listarCategorias, listarFornecedores } from "@/lib/dados/cadastros";
import { buscarConta } from "@/lib/dados/contas";
import { podeLancar } from "@/lib/tipos";
import { urlDoComprovante } from "@/lib/dados/financeiro";
import { data as fmtData, hoje, reais } from "@/lib/formato";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BotaoCopiar } from "@/components/botao-copiar";
import { linhaFormatada } from "@/lib/boleto/linha";
import { FormularioConta } from "../formulario-conta";

export const metadata: Metadata = { title: "Conta a pagar" };

export default async function PaginaConta({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const usuario = await exigirValores();
  const conta = await buscarConta(id);
  if (!conta) notFound();
  const [fornecedores, categorias, boleto, comprovante] = await Promise.all([
    listarFornecedores(),
    listarCategorias(),
    urlDoComprovante(conta.boleto_path),
    urlDoComprovante(conta.comprovante_path),
  ]);

  return (
    <div className="space-y-6">
      <Link href="/contas" className="inline-flex items-center gap-1 text-sm text-marinho-300 hover:text-laranja-700">
        <ArrowLeft className="size-4" /> Contas a pagar
      </Link>

      <div>
        <h1 className="text-2xl font-semibold">{conta.descricao}</h1>
        <p className="mt-1 text-sm text-marinho-300">
          {reais(conta.valor)} · vence {fmtData(conta.vencimento)}
          {conta.pago_em ? ` · paga em ${fmtData(conta.pago_em)}${conta.pagador ? ` por ${conta.pagador}` : ""}` : ""}
          {conta.nota_descricao ? ` · nota: ${conta.nota_descricao}` : " · sem nota ligada"}
        </p>
        {(conta.linha_digitavel || conta.pix_copia_cola) && (
          <div className="mt-3 space-y-2 rounded border border-marinho-100 p-3 dark:border-marinho-300">
            {conta.linha_digitavel && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs uppercase tracking-wide text-marinho-300">Código de barras</span>
                <span className="tabular text-sm">{linhaFormatada(conta.linha_digitavel)}</span>
                <BotaoCopiar valor={conta.linha_digitavel} />
              </div>
            )}
            {conta.pix_copia_cola && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs uppercase tracking-wide text-marinho-300">PIX copia e cola</span>
                <span className="max-w-xl truncate text-sm">{conta.pix_copia_cola}</span>
                <BotaoCopiar valor={conta.pix_copia_cola} />
              </div>
            )}
          </div>
        )}

        <p className="mt-3 flex gap-4 text-sm">
          {boleto && (
            <a href={boleto} target="_blank" rel="noreferrer" className="text-laranja-700 hover:underline">
              ver o boleto
            </a>
          )}
          {comprovante && (
            <a href={comprovante} target="_blank" rel="noreferrer" className="text-laranja-700 hover:underline">
              ver o comprovante do pagamento
            </a>
          )}
        </p>
      </div>

      {podeLancar(usuario.perfil) && (
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Editar a conta</CardTitle>
        </CardHeader>
        <CardContent>
          <FormularioConta
            fornecedores={fornecedores.map((f) => ({ id: f.id, nome: f.nome }))}
            categorias={categorias.map((c) => ({ id: c.id, nome: c.nome }))}
            hoje={hoje()}
            conta={{
              id: conta.id,
              descricao: conta.descricao,
              valor: conta.valor,
              vencimento: conta.vencimento,
              documento: conta.documento,
              observacao: conta.observacao,
              fornecedor_id: conta.fornecedor_id,
              categoria_id: conta.categoria_id,
              linha_digitavel: conta.linha_digitavel,
              pix_copia_cola: conta.pix_copia_cola,
              boleto_path: conta.boleto_path,
            }}
          />
        </CardContent>
      </Card>
      )}
    </div>
  );
}
