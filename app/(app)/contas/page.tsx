import type { Metadata } from "next";
import { atalhosDePeriodo } from "@/lib/dados/atalhos-periodo";
import { Exportar } from "@/components/exportar";
import { FileText } from "lucide-react";

import { exigirValores } from "@/lib/perfil";
import { podeLancar } from "@/lib/tipos";
import { aeronaveAtiva, listarCategorias, listarFornecedores, listarSocios } from "@/lib/dados/cadastros";
import { listarContas } from "@/lib/dados/contas";
import { hoje, reais } from "@/lib/formato";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Filtros } from "@/components/filtros";
import { camposPeriodo, lerPeriodo, noPeriodo, rotuloPeriodo } from "@/lib/periodo";
import { FormularioConta } from "./formulario-conta";
import { TabelaContas } from "./tabela-contas";

export const metadata: Metadata = { title: "Contas a pagar" };

export default async function PaginaContas({ searchParams }: { searchParams: Promise<{ de?: string; ate?: string; situacao?: string }> }) {
  const busca = await searchParams;
  const periodo = lerPeriodo(busca);
  const rotulo = rotuloPeriodo(periodo);
  const usuario = await exigirValores();
  const aeronave = await aeronaveAtiva();
  const atalhos = await atalhosDePeriodo(aeronave.id, { revisoes: false });
  const [contas, fornecedores, categorias, socios] = await Promise.all([
    listarContas(aeronave.id),
    listarFornecedores(),
    listarCategorias(),
    listarSocios({ somenteAtivos: true }),
  ]);

  const lancar = podeLancar(usuario.perfil);
  const abertas = contas.filter((c) => !c.pago_em);
  const vencidas = abertas.filter((c) => c.situacao === "VENCIDA");
  const logo = abertas.filter((c) => c.situacao === "VENCE_EM_BREVE");
  const semNota = abertas.filter((c) => !c.despesa_id);
  const soma = (lista: typeof contas) => lista.reduce((s, c) => s + c.valor, 0);
  // A tabela segue o filtro (período pelo VENCIMENTO); os cartões de cima olham tudo.
  const filtradas = contas.filter(
    (c) => noPeriodo(c.vencimento, periodo) && (busca.situacao === "ABERTA" ? !c.pago_em : busca.situacao === "PAGA" ? Boolean(c.pago_em) : true),
  );
  const filtrando = Boolean(rotulo || busca.situacao);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Contas a pagar</h1>
          <p className="mt-1 text-sm text-marinho-300">
            Boletos e vencimentos. Não entra em rateio nem no extrato: o custo vem da nota lançada em Despesas, e aqui você liga uma coisa na outra. Clique no nome da conta para editar.
          </p>
        </div>
        <Exportar
          rota="/contas/exportar"
          titulo="Exportar as contas a pagar"
          descricao="Vencimento, valor, situação, quem pagou, a nota ligada e o código de barras."
          periodo={{ modo: "intervalo", atalhos, rotulo: "Vencimento", de: periodo.de ?? undefined, ate: periodo.ate ?? undefined }}
          campos={[
            { nome: "situacao", rotulo: "Situação", tipo: "select", todos: "Em aberto e pagas", valor: busca.situacao, opcoes: [{ valor: "ABERTA", rotulo: "Só as em aberto" }, { valor: "PAGA", rotulo: "Só as pagas" }] },
          ]}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <Card className={vencidas.length > 0 ? "border-erro" : undefined}>
          <CardHeader className="p-4">
            <p className="text-xs uppercase tracking-wide text-marinho-300">Vencidas</p>
            <CardTitle className="tabular text-lg">{reais(soma(vencidas))}</CardTitle>
            <p className="text-xs text-marinho-300">{vencidas.length} conta(s)</p>
          </CardHeader>
        </Card>
        <Card className={logo.length > 0 ? "border-atencao" : undefined}>
          <CardHeader className="p-4">
            <p className="text-xs uppercase tracking-wide text-marinho-300">Vencem em 7 dias</p>
            <CardTitle className="tabular text-lg">{reais(soma(logo))}</CardTitle>
            <p className="text-xs text-marinho-300">{logo.length} conta(s)</p>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="p-4">
            <p className="text-xs uppercase tracking-wide text-marinho-300">Total em aberto</p>
            <CardTitle className="tabular text-lg">{reais(soma(abertas))}</CardTitle>
            <p className="text-xs text-marinho-300">{abertas.length} conta(s)</p>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="p-4">
            <p className="text-xs uppercase tracking-wide text-marinho-300">Sem nota ligada</p>
            <CardTitle className="tabular text-lg">{semNota.length}</CardTitle>
            <p className="text-xs text-marinho-300">de {abertas.length} em aberto</p>
          </CardHeader>
        </Card>
      </div>

      {lancar && (
      <Card className="border-laranja">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <FileText className="size-4" /> Lançar uma conta
          </CardTitle>
        </CardHeader>
        <CardContent>
          <FormularioConta
            fornecedores={fornecedores.map((f) => ({ id: f.id, nome: f.nome }))}
            categorias={categorias.map((c) => ({ id: c.id, nome: c.nome }))}
            hoje={hoje()}
          />
        </CardContent>
      </Card>
      )}

      <Filtros atalhos={atalhos}
        hrefLimpar="/contas"
        campos={[
          { ...camposPeriodo(periodo)[0], rotulo: "Vence de" },
          { ...camposPeriodo(periodo)[1], rotulo: "Vence até" },
          { nome: "situacao", rotulo: "Situação", tipo: "select", valor: busca.situacao, opcoes: [{ valor: "ABERTA", rotulo: "Em aberto" }, { valor: "PAGA", rotulo: "Pagas" }] },
        ]}
      />
      {filtrando && (
        <p className="-mt-6 text-sm text-marinho-300">
          {filtradas.length} conta{filtradas.length === 1 ? "" : "s"}{rotulo ? ` com vencimento ${rotulo}` : ""} · {reais(soma(filtradas))}
        </p>
      )}

      <TabelaContas
        contas={filtradas}
        socios={socios.map((s) => ({ id: s.id, apelido: s.apelido }))}
        admin={usuario.perfil === "admin"}
        lancar={lancar}
        hoje={hoje()}
      />
    </div>
  );
}
