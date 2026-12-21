"use client";

import { ZonaDeArquivo } from "@/components/zona-de-arquivo";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { useEnvioSemLimpar } from "@/lib/use-envio";
import { Loader2, Save, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, Textarea } from "@/components/ui/select";
import { Alerta } from "@/components/ui/alerta";
import { Badge } from "@/components/ui/badge";
import { acompanhar, enviarArquivo } from "@/lib/upload-cliente";
import { CRITERIOS, ROTULO_CRITERIO, type CriterioRateio } from "@/lib/tipos";
import { data as fmtData, lerNumero, reais } from "@/lib/formato";
import { casarVoo } from "@/lib/casar-voo";
import type { DespesaLinha } from "@/lib/dados/financeiro";
import type { AtalhoDasHoras } from "@/lib/dados/atalhos-periodo";
import { cn } from "@/lib/utils";
import { apagarDespesa, criarFornecedor, editarDespesa, salvarDespesa, type Resultado } from "./acoes";

const INICIAL: Resultado = { ok: true, mensagem: "" };

export type VooResumo = {
  id: string;
  data: string;
  data_volta?: string | null;
  socio_id: string | null;
  socio: string | null;
  origem: string | null;
  destino: string | null;
  escalas?: string[];
  dividido?: boolean;
};

/** Item da nota: `voo_id` = de quem estava no voo; `criterio` = divisão própria (v53); nenhum = segue a despesa. */
type ItemNota = { descricao: string; valor: string; voo_id: string; criterio: "" | "IGUAL" | "POR_HORAS" };

/** O seletor de cada item guarda voo e critério num valor só. */
const destinoDoItem = (i: ItemNota) => i.voo_id || (i.criterio ? `C:${i.criterio}` : "");
const lerDestino = (v: string): Pick<ItemNota, "voo_id" | "criterio"> =>
  v.startsWith("C:") ? { voo_id: "", criterio: v.slice(2) as ItemNota["criterio"] } : { voo_id: v, criterio: "" };

/** "03/09 SNTF → SBSV · ARTHUR" — o voo no seletor de cada item. */
function rotuloVoo(v: VooResumo): string {
  const quem = v.dividido ? "DIVIDIDO" : (v.socio ?? "SOCIEDADE");
  return `${fmtData(v.data).slice(0, 5)} ${v.origem ?? "?"} → ${v.destino ?? "?"} · ${quem}`;
}

/** Critério da tela: os do banco + "pelo voo" (IGUAL + rateio_pelo_voo no banco). */
type CriterioTela = CriterioRateio | "PELO_VOO";
const rotuloCriterio = (c: CriterioTela) => (c === "PELO_VOO" ? "Pelo voo (quem estava nele)" : ROTULO_CRITERIO[c]);

/** Categorias em que o custo é de quem estava com o avião naquele dia. */
const CATEGORIAS_DO_VOO = ["TAXAS DE POUSO E NAVEGAÇÃO", "HANGAR"];

function Botao({ edicao, pendente, impedido }: { edicao: boolean; pendente?: boolean; impedido?: boolean }) {
  const pending = useFormStatus().pending || Boolean(pendente);
  return (
    <Button type="submit" size={edicao ? "padrao" : "campo"} disabled={pending || Boolean(impedido)}>
      {pending ? <Loader2 className="animate-spin" /> : <Save />}
      {pending ? "Salvando…" : edicao ? "Salvar alterações" : "Lançar despesa"}
    </Button>
  );
}

export function FormularioDespesa({
  despesa,
  socios,
  categorias,
  fornecedores,
  voosRecentes,
  hoje,
  socioLogadoId,
  podeApagar,
  atalhosHoras = [],
}: {
  despesa?: DespesaLinha;
  socios: { id: string; apelido: string; cota: number }[];
  categorias: { id: number; nome: string }[];
  fornecedores: { id: string; nome: string }[];
  voosRecentes: VooResumo[];
  hoje: string;
  socioLogadoId: string | null;
  podeApagar: boolean;
  /** Ciclos das revisões e "desde a revisão de N h" para o período das horas. */
  atalhosHoras?: AtalhoDasHoras[];
}) {
  const edicao = Boolean(despesa);
  const [estado, aoEnviar, pendente] = useEnvioSemLimpar(edicao ? editarDespesa : salvarDespesa, INICIAL);

  const [data, setData] = useState(despesa?.data ?? hoje);
  const [categoriaId, setCategoriaId] = useState(String(despesa?.categoria_id ?? categorias[0]?.id ?? ""));
  const [criterio, setCriterio] = useState<CriterioTela>(despesa?.rateio_pelo_voo ? "PELO_VOO" : (despesa?.criterio ?? "IGUAL"));
  const [vooRateio, setVooRateio] = useState(despesa?.rateio_pelo_voo ? (despesa.voo_id ?? "") : "");
  const [socioDireto, setSocioDireto] = useState(despesa?.socio_direto_id ?? "");
  const [pagador, setPagador] = useState(
    despesa
      ? (despesa.pagadores?.length ? "VARIOS" : (despesa.pagador_socio_id ?? (despesa.pago_pelos_socios ? "SOCIOS" : "CAIXA")))
      : (socioLogadoId ?? "CAIXA"),
  );
  const [comprovante, setComprovante] = useState<string | null>(despesa?.comprovante_path ?? null);
  // comprovante do PAGAMENTO (v54): só no lançamento; depois, pela ficha da despesa
  const [pagamento, setPagamento] = useState<string | null>(null);
  const [enviandoPagamento, setEnviandoPagamento] = useState(false);
  const [erroPagamento, setErroPagamento] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erroArquivo, setErroArquivo] = useState<string | null>(null);
  const [listaFornecedores, setListaFornecedores] = useState(fornecedores);
  const [fornecedorId, setFornecedorId] = useState(despesa?.fornecedor_id ?? "");
  const [novoFornecedor, setNovoFornecedor] = useState("");
  const [confirmarApagar, setConfirmarApagar] = useState(false);
  const [sugestao, setSugestao] = useState<string | null>(null);
  const [descricao, setDescricao] = useState(despesa?.descricao ?? "");
  // O campo é o valor da NOTA; o que rateia é o pago (nota − desconto).
  const [valor, setValor] = useState(despesa ? (despesa.valor + despesa.desconto).toFixed(2).replace(".", ",") : "");
  // Vários pagadores: cada linha é um sócio e o que ele colocou.
  const [pagadores, setPagadores] = useState<{ socio_id: string; valor: string }[]>(
    despesa?.pagadores?.length
      ? despesa.pagadores.map((p) => ({ socio_id: p.socio_id ?? "CAIXA", valor: p.valor.toFixed(2).replace(".", ",") }))
      : [{ socio_id: "", valor: "" }],
  );
  const [desconto, setDesconto] = useState(despesa && despesa.desconto > 0 ? despesa.desconto.toFixed(2).replace(".", ",") : "");
  const [leitura, setLeitura] = useState<{ confianca: number; observacao: string; fornecedor: string | null } | null>(null);
  const [itens, setItens] = useState<ItemNota[]>((despesa?.itens ?? []).map((i) => ({ descricao: i.descricao, valor: i.valor.toFixed(2).replace(".", ","), voo_id: i.voo_id ?? "", criterio: i.voo_id ? "" : (i.criterio ?? "") })));
  const [periodoInicio, setPeriodoInicio] = useState(despesa?.periodo_inicio ?? "");
  const [periodoFim, setPeriodoFim] = useState(despesa?.periodo_fim ?? "");
  const numero = (t: string) => lerNumero(t) ?? 0;
  const somaItens = itens.reduce((t, i) => t + numero(i.valor), 0);
  const itensDeVoo = itens.filter((i) => i.voo_id);
  const somaDeVoo = itensDeVoo.reduce((t, i) => t + numero(i.valor), 0);
  const itensPorCota = itens.filter((i) => !i.voo_id && i.criterio === "IGUAL");
  const itensPorHoras = itens.filter((i) => !i.voo_id && i.criterio === "POR_HORAS");
  const somaDe = (l: ItemNota[]) => l.reduce((t, i) => t + numero(i.valor), 0);
  const comDestino = itensDeVoo.length + itensPorCota.length + itensPorHoras.length;
  const somaComDestino = somaDeVoo + somaDe(itensPorCota) + somaDe(itensPorHoras);
  // quanto vai para cada um só pelos itens ligados a voo (prévia; o banco faz a conta final)
  const previaPorVoo = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const i of itens) {
      if (!i.voo_id) continue;
      const v = voosRecentes.find((x) => x.id === i.voo_id);
      const quem = !v ? "?" : v.dividido ? "dividido entre os do voo" : (v.socio ?? "todos (voo da sociedade)");
      mapa.set(quem, (mapa.get(quem) ?? 0) + numero(i.valor));
    }
    return [...mapa.entries()].sort((a, b) => b[1] - a[1]);
  }, [itens, voosRecentes]);
  /** Liga cada item ao voo da data/aeródromo que ele cita (só os ainda sem voo). */
  const acharVoos = (lista: ItemNota[], dataNota: string) =>
    lista.map((i) => (i.voo_id || i.criterio ? i : { ...i, voo_id: casarVoo(i.descricao, voosRecentes, dataNota) ?? "" }));
  const descontoNumero = numero(desconto);
  const valorNota = numero(valor);
  const valorPago = Math.round(Math.max(0, valorNota - descontoNumero) * 100) / 100;
  const somaPagadores = pagadores.reduce((t, p) => t + numero(p.valor), 0);
  const valorNumero = valorPago;
  // "Mais de um pagou" com a soma diferente do valor: o botão fica travado (o selo diz quanto falta).
  const pagadoresNaoFecham = pagador === "VARIOS" && Math.abs(somaPagadores - valorNumero) >= 0.01;
  const mudarPagador = (i: number, campo: "socio_id" | "valor", v: string) => setPagadores((l) => l.map((x, k) => (k === i ? { ...x, [campo]: v } : x)));
  const [lendo, setLendo] = useState(false);

  const categoriaNome = categorias.find((c) => String(c.id) === categoriaId)?.nome ?? "";

  // Custo de pouso / hangar: cruza com o voo daquele dia (± 1) e sugere DIRETO.
  const vooDoDia = useMemo(() => {
    if (!CATEGORIAS_DO_VOO.includes(categoriaNome)) return null;
    const alvo = new Date(`${data}T00:00:00Z`).getTime();
    const candidatos = voosRecentes
      .map((v) => ({ v, dist: Math.abs(new Date(`${v.data}T00:00:00Z`).getTime() - alvo) }))
      .filter((c) => c.dist <= 86_400_000)
      .sort((a, b) => a.dist - b.dist);
    return candidatos[0]?.v ?? null;
  }, [categoriaNome, data, voosRecentes]);

  const temItemDeVoo = itens.some((i) => i.voo_id);
  const sugeriuVoo = useRef(false);
  useEffect(() => {
    if (edicao) return;
    if (temItemDeVoo) {
      // Os itens já foram ligados aos voos deles: a sugestão "voo do dia"
      // (posta antes de os itens chegarem) sai, e o resto volta a ser igual.
      setSugestao(null);
      if (sugeriuVoo.current) {
        sugeriuVoo.current = false;
        setCriterio((c) => (c === "PELO_VOO" ? "IGUAL" : c));
        setVooRateio("");
      }
      return;
    }
    if (!vooDoDia) {
      setSugestao(null);
      return;
    }
    // Pelo voo: segue a divisão dele (um sócio, vários ou a sociedade).
    setCriterio("PELO_VOO");
    setVooRateio(vooDoDia.id);
    sugeriuVoo.current = true;
    const quem = vooDoDia.dividido ? "dividido entre sócios" : vooDoDia.socio_id ? `de ${vooDoDia.socio}` : "da sociedade";
    setSugestao(`Voo de ${fmtData(vooDoDia.data)} (${vooDoDia.origem ?? "?"} → ${vooDoDia.destino ?? "?"}), ${quem}: a despesa vai para quem estava nele.`);
  }, [vooDoDia, edicao, temItemDeVoo]);

  async function tratarComprovante(arquivo: File | undefined) {
    if (!arquivo) return;
    setErroArquivo(null);
    setEnviando(true);
    // Sobe o arquivo e, ao mesmo tempo, manda ler. A leitura é acessória:
    // se falhar, o comprovante fica anexado e a pessoa digita.
    const leituraPromessa = edicao ? null : lerComprovanteNoServidor(arquivo);
    const r = await enviarArquivo(arquivo, "comprovantes", `COMPROVANTE - ${categoriaNome}`);
    setEnviando(false);
    if (!r.ok) return setErroArquivo(r.mensagem);
    setComprovante(r.caminho);
    if (leituraPromessa) await leituraPromessa;
  }

  async function tratarPagamento(arquivo: File) {
    setErroPagamento(null);
    setEnviandoPagamento(true);
    const r = await enviarArquivo(arquivo, "comprovantes", "PAGAMENTO - DESPESA");
    setEnviandoPagamento(false);
    if (!r.ok) return setErroPagamento(r.mensagem);
    setPagamento(r.caminho);
  }

  async function lerComprovanteNoServidor(arquivo: File) {
    setLendo(true);
    try {
      const form = new FormData();
      form.append("arquivo", arquivo);
      const resp = await acompanhar(fetch("/api/comprovante", { method: "POST", body: form }));
      const lido = (await resp.json()) as { erro?: string; legivel: boolean; fornecedor: string | null; data: string | null; valor: number | null; descricao: string | null; categoria: string | null; itens?: { descricao: string; valor: number }[]; confianca: number; observacao: string };
      if (!resp.ok) throw new Error(lido.erro ?? "Falha na leitura.");
      if (lido.data) setData(lido.data);
      if (lido.valor !== null) setValor(lido.valor.toFixed(2).replace(".", ","));
      if (lido.descricao) setDescricao(lido.descricao);
      const cat = categorias.find((c) => c.nome === lido.categoria);
      if (cat) setCategoriaId(String(cat.id));
      const lidos = acharVoos(
        (lido.itens ?? []).map((i) => ({ descricao: i.descricao, valor: i.valor.toFixed(2).replace(".", ","), voo_id: "", criterio: "" as const })),
        lido.data ?? data,
      );
      setItens(lidos);
      if (lidos.some((i) => i.voo_id)) setCriterio("IGUAL");
      if (lido.fornecedor) {
        const existente = listaFornecedores.find((f) => f.nome === lido.fornecedor || f.nome.startsWith(lido.fornecedor!.split(" ")[0]) && lido.fornecedor!.split(" ").length > 1 && f.nome.includes(lido.fornecedor!.split(" ")[1]));
        if (existente) setFornecedorId(existente.id);
        else setNovoFornecedor(lido.fornecedor);
      }
      setLeitura({ confianca: lido.confianca, observacao: lido.observacao, fornecedor: lido.fornecedor });
    } catch (e) {
      setErroArquivo(`Comprovante anexado, mas não consegui ler: ${e instanceof Error ? e.message : "falha"}. Preencha à mão.`);
    } finally {
      setLendo(false);
    }
  }

  async function cadastrarFornecedor() {
    const r = await criarFornecedor(novoFornecedor, "PJ");
    if (!r.ok) return setErroArquivo(r.mensagem);
    setListaFornecedores((l) => [...l.filter((f) => f.id !== r.id), { id: r.id, nome: r.nome }].sort((a, b) => a.nome.localeCompare(b.nome)));
    setFornecedorId(r.id);
    setNovoFornecedor("");
  }

  const cotaTotal = socios.reduce((s, x) => s + x.cota, 0) || 100;

  return (
    <div className="space-y-6">
      <form onSubmit={aoEnviar} className="space-y-5">
        {despesa && <input type="hidden" name="id" value={despesa.id} />}
        <input type="hidden" name="comprovante_path" value={comprovante ?? ""} />
        {!edicao && <input type="hidden" name="pagamento_path" value={pagamento ?? ""} />}
        {estado.mensagem && <Alerta tom={estado.ok ? "ok" : "erro"}>{estado.mensagem}</Alerta>}

        {!edicao && (
          <ZonaDeArquivo
            onArquivo={tratarComprovante}
            ocupado={enviando || lendo}
            textoOcupado={lendo ? "Lendo o comprovante…" : "Enviando…"}
            compacta={Boolean(comprovante)}
            titulo={
              comprovante
                ? "Comprovante anexado. Arquivo errado? Arraste outro, escolha ou cole (Ctrl+V)."
                : "Arraste o comprovante aqui, escolha abaixo ou cole um print (Ctrl+V)"
            }
            rodape="O app lê fornecedor, valor, data e categoria; você confere e lança."
          >
            {leitura && (
              <p className={`text-xs ${leitura.confianca >= 0.8 ? "text-ok" : "text-atencao"}`}>
                lido da foto ({Math.round(leitura.confianca * 100)} %) — confira os campos
              </p>
            )}
            {leitura?.observacao && <p className="text-xs text-marinho-300">{leitura.observacao}</p>}
            {erroArquivo && <p className="text-xs text-erro">{erroArquivo}</p>}
          </ZonaDeArquivo>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="data">Data</Label>
            <Input id="data" name="data" type="date" value={data} onChange={(e) => setData(e.target.value)} required className="h-12" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="valor_nota">Valor da nota (R$)</Label>
            <Input
              id="valor_nota"
              inputMode="decimal"
              placeholder="0,00"
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              required
              className="tabular h-12 text-lg font-semibold"
            />
            {/* o que vai para o banco é o pago: é ele que rateia */}
            <input type="hidden" name="valor" value={valorPago.toFixed(2).replace(".", ",")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="desconto">Desconto (R$)</Label>
            <Input id="desconto" name="desconto" inputMode="decimal" placeholder="0,00" value={desconto} onChange={(e) => setDesconto(e.target.value)} className="tabular h-12" />
            <p className={descontoNumero > 0 ? "text-sm font-semibold" : "text-xs text-marinho-300"}>
              {descontoNumero > 0
                ? `A pagar e dividir entre os sócios: ${reais(valorPago)}`
                : "À vista, negociado: deixe em branco quando não houver."}
            </p>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="descricao">Descrição</Label>
            <Input id="descricao" name="descricao" value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="ex.: TAXA DE POUSO SBSV" required className="h-12 uppercase" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="categoria_id">Categoria</Label>
            <Select id="categoria_id" name="categoria_id" value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)} className="h-12">
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fornecedor_id">Fornecedor</Label>
            <Select id="fornecedor_id" name="fornecedor_id" value={fornecedorId} onChange={(e) => setFornecedorId(e.target.value)} className="h-12">
              <option value="">—</option>
              {listaFornecedores.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nome}
                </option>
              ))}
            </Select>
            <div className="flex gap-2">
              <Input value={novoFornecedor} onChange={(e) => setNovoFornecedor(e.target.value)} placeholder="Novo fornecedor…" className="h-9 text-xs uppercase" />
              <Button type="button" variant="secundario" size="pequeno" onClick={cadastrarFornecedor} disabled={novoFornecedor.trim().length < 2}>
                Cadastrar
              </Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pagador">Quem pagou</Label>
            <Select id="pagador" name="pagador" value={pagador} onChange={(e) => setPagador(e.target.value)} className="h-12">
              <option value="CAIXA">Caixa da sociedade</option>
              <option value="SOCIOS">Cada sócio pagou a parte dele (direto ao fornecedor)</option>
              <option value="VARIOS">Mais de um pagou (sócios e/ou caixa)…</option>
              {socios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.apelido} (do próprio bolso)
                </option>
              ))}
            </Select>
            {pagador === "SOCIOS" && (
              <p className="text-xs text-marinho-300">
                Não sai do caixa e não vira cobrança no extrato: cada um já pagou a parte dele. Continua no custo por sócio.
              </p>
            )}
            {pagador === "VARIOS" && (
              <p className="text-xs text-marinho-300">
                Cada sócio entra com crédito do que colocou e a parte do caixa sai do saldo da sociedade; o rateio continua dividindo o custo pela regra escolhida ao
                lado.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="criterio">Rateio</Label>
            <Select id="criterio" name="criterio" value={criterio} onChange={(e) => {
                sugeriuVoo.current = false;
                setCriterio(e.target.value as CriterioTela);
              }} className="h-12">
              {CRITERIOS.map((c) => (
                <option key={c} value={c}>
                  {ROTULO_CRITERIO[c]}
                </option>
              ))}
              {voosRecentes.length > 0 && <option value="PELO_VOO">{rotuloCriterio("PELO_VOO")}</option>}
            </Select>
          </div>
        </div>

        {pagador === "VARIOS" && (
          <div className="space-y-3 rounded-lg border border-laranja p-4">
            <p className="text-sm font-semibold">Quem pagou e quanto</p>
            {pagadores.map((p, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_200px_auto]">
                <Select name="pagador_socio" value={p.socio_id} onChange={(e) => mudarPagador(i, "socio_id", e.target.value)} className="h-11">
                  <option value="">Escolha quem pagou…</option>
                  {socios.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.apelido}
                    </option>
                  ))}
                  <option value="CAIXA">Caixa da sociedade</option>
                </Select>
                <Input
                  name="pagador_valor"
                  inputMode="decimal"
                  value={p.valor}
                  onChange={(e) => mudarPagador(i, "valor", e.target.value)}
                  placeholder="0,00"
                  className="tabular h-11 font-semibold"
                />
                <Button type="button" variant="fantasma" size="pequeno" onClick={() => setPagadores((l) => l.filter((_, k) => k !== i))}>
                  tirar
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="secundario" size="pequeno" onClick={() => setPagadores((l) => [...l, { socio_id: "", valor: "" }])}>
                + sócio
              </Button>
              <span className="tabular text-sm">
                Soma: <strong>{reais(somaPagadores)}</strong> de {reais(valorNumero)}
              </span>
              {valorNumero > 0 && (
                <Badge variant={Math.abs(somaPagadores - valorNumero) < 0.01 ? "ok" : "atencao"}>
                  {Math.abs(somaPagadores - valorNumero) < 0.01
                    ? "fecha certinho"
                    : somaPagadores < valorNumero
                      ? `faltam ${reais(valorNumero - somaPagadores)}`
                      : `${reais(somaPagadores - valorNumero)} a mais`}
                </Badge>
              )}
            </div>
          </div>
        )}

        {sugestao && <Alerta tom="info">{sugestao}</Alerta>}

        {criterio === "PELO_VOO" && (
          <div className="space-y-1.5">
            <Label htmlFor="voo_rateio">Voo</Label>
            <Select id="voo_rateio" name="voo_rateio" value={vooRateio} onChange={(e) => setVooRateio(e.target.value)} required={!temItemDeVoo} className="h-12">
              <option value="">{temItemDeVoo ? "Nenhum: só os itens ligados aos voos" : "Escolha o voo…"}</option>
              {voosRecentes.map((v) => (
                <option key={v.id} value={v.id}>
                  {rotuloVoo(v)}
                </option>
              ))}
            </Select>
            <p className="text-xs text-marinho-300">
              Vai para quem estava no voo: o sócio dele, a divisão entre sócios, ou todos pela cota quando é da sociedade.
              {temItemDeVoo && " Itens ligados a outro voo seguem o voo deles; o resto, dividido igual."}
            </p>
          </div>
        )}

        {criterio === "DIRETO" && (
          <div className="space-y-1.5">
            <Label htmlFor="socio_direto_id">Sócio que arca com tudo</Label>
            <Select id="socio_direto_id" name="socio_direto_id" value={socioDireto} onChange={(e) => setSocioDireto(e.target.value)} required className="h-12">
              <option value="">Escolha…</option>
              {socios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.apelido}
                </option>
              ))}
            </Select>
          </div>
        )}

        {(criterio === "POR_HORAS" || itensPorHoras.length > 0) && (
          <div className="space-y-2 rounded-lg border border-marinho-100 p-4 dark:border-marinho-300">
            <p className="text-sm font-semibold">
              {criterio === "POR_HORAS" ? "Horas voadas de qual período?" : "Horas voadas de qual período? (para os itens divididos por horas)"}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="periodo_inicio">De (em branco = mês da despesa)</Label>
                <Input id="periodo_inicio" name="periodo_inicio" type="date" value={periodoInicio} onChange={(e) => setPeriodoInicio(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="periodo_fim">até</Label>
                <Input id="periodo_fim" name="periodo_fim" type="date" value={periodoFim} onChange={(e) => setPeriodoFim(e.target.value)} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-marinho-300">Atalhos:</span>
              {[{ rotulo: "Mês da despesa", de: "", ate: "" as string | null }, ...atalhosHoras].map((a) => {
                const ate = a.ate ?? data;
                const marcado = periodoInicio === a.de && periodoFim === (a.de ? ate : "");
                return (
                  <button
                    key={a.rotulo}
                    type="button"
                    onClick={() => {
                      setPeriodoInicio(a.de);
                      setPeriodoFim(a.de ? ate : "");
                    }}
                    className={cn("rounded border px-2 py-1 text-left", marcado ? "border-laranja bg-laranja/10 font-semibold" : "border-marinho-100 hover:border-laranja dark:border-marinho-300")}
                  >
                    {a.rotulo}
                    {a.de && a.ate === null ? ` até ${fmtData(data)}` : ""}
                  </button>
                );
              })}
            </div>
            {periodoInicio && periodoFim && periodoInicio > periodoFim && <p className="text-xs text-erro">A data de início está depois da data final.</p>}
          </div>
        )}

        {criterio === "MANUAL" && comDestino > 0 && (
          <Alerta tom="atencao">No rateio manual os percentuais valem para a nota inteira: a divisão escolhida em cada item não é usada.</Alerta>
        )}

        {criterio === "MANUAL" && (
          <div className="grid gap-3 sm:grid-cols-4">
            {socios.map((s) => {
              const atual = despesa?.rateios.find((r) => r.socio_id === s.id)?.percentual;
              return (
                <div key={s.id} className="space-y-1.5">
                  <Label htmlFor={`pct_${s.id}`}>{s.apelido} (%)</Label>
                  <Input
                    id={`pct_${s.id}`}
                    name={`pct_${s.id}`}
                    inputMode="decimal"
                    defaultValue={(atual ?? Math.round((s.cota / cotaTotal) * 10000) / 100).toString().replace(".", ",")}
                    className="tabular"
                  />
                </div>
              );
            })}
            <p className="text-xs text-marinho-300 sm:col-span-4">Os percentuais precisam somar 100 %.</p>
          </div>
        )}

        {edicao && (
        <div className="space-y-1.5">
          <Label>Comprovante</Label>
          <ZonaDeArquivo
            onArquivo={tratarComprovante}
            ocupado={enviando}
            compacta={Boolean(comprovante)}
            titulo={comprovante ? "Comprovante anexado. Para trocar, arraste outro, escolha ou cole (Ctrl+V)." : "Arraste o comprovante aqui, escolha abaixo ou cole um print (Ctrl+V)"}
          >
            {erroArquivo && <p className="text-xs text-erro">{erroArquivo}</p>}
          </ZonaDeArquivo>
        </div>
        )}

        {/* Itens da nota: cada um pode ir para o voo, pela cota ou pelas horas; o resto segue o rateio escolhido. */}
        <div className="space-y-2 rounded-lg border border-marinho-100 p-4 dark:border-marinho-300">
          <input type="hidden" name="itens_json" value={JSON.stringify(itens.map((i) => ({ descricao: i.descricao, valor: numero(i.valor), ...(i.voo_id ? { voo_id: i.voo_id } : i.criterio ? { criterio: i.criterio } : {}) })))} />
          <div className="flex items-center justify-between">
            <Label>Itens da nota {itens.length > 0 && <span className="text-marinho-300">({itens.length})</span>}</Label>
            <span className="flex gap-1">
              {itens.length > 0 && voosRecentes.length > 0 && itens.some((i) => !i.voo_id && !i.criterio) && (
                <Button type="button" variant="fantasma" size="pequeno" onClick={() => setItens((l) => acharVoos(l, data))}>
                  achar os voos pela data
                </Button>
              )}
              <Button type="button" variant="fantasma" size="pequeno" onClick={() => setItens((l) => [...l, { descricao: "", valor: "", voo_id: "", criterio: "" }])}>
                + item
              </Button>
            </span>
          </div>
          {itens.length === 0 && <p className="text-xs text-marinho-300">A foto da nota preenche os itens sozinha quando ela discrimina mais de um. Opcional.</p>}
          {itens.map((i, idx) => (
            <div key={idx} className="grid grid-cols-[1fr_7rem_auto] gap-2 border-b border-marinho-100 pb-2 last:border-0 dark:border-marinho-300">
              <Input value={i.descricao} onChange={(e) => setItens((l) => l.map((x, j) => (j === idx ? { ...x, descricao: e.target.value } : x)))} placeholder="item" className="uppercase" aria-label="Item" />
              <Input value={i.valor} onChange={(e) => setItens((l) => l.map((x, j) => (j === idx ? { ...x, valor: e.target.value } : x)))} inputMode="decimal" placeholder="0,00" className="tabular" aria-label="Valor do item" />
              <Button type="button" variant="fantasma" size="pequeno" onClick={() => setItens((l) => l.filter((_, j) => j !== idx))} aria-label="Tirar item">
                tirar
              </Button>
              <Select
                value={destinoDoItem(i)}
                onChange={(e) => setItens((l) => l.map((x, j) => (j === idx ? { ...x, ...lerDestino(e.target.value) } : x)))}
                aria-label="Como dividir este item"
                className={destinoDoItem(i) ? "col-span-3 h-9 text-sm" : "col-span-3 h-9 text-sm text-marinho-300"}
              >
                <option value="">segue o rateio da despesa — {rotuloCriterio(criterio).toLowerCase()}</option>
                <option value="C:IGUAL">por cota — partes iguais entre os sócios</option>
                <option value="C:POR_HORAS">por horas voadas — no período escolhido</option>
                {voosRecentes.length > 0 && (
                  <optgroup label="cobrar de quem estava no voo">
                    {voosRecentes.map((v) => (
                      <option key={v.id} value={v.id}>
                        {rotuloVoo(v)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </Select>
            </div>
          ))}
          {comDestino > 0 && (
            <div className="space-y-1 rounded-md bg-areia-200 p-3 text-sm dark:bg-marinho-700">
              <p>
                <strong>
                  {comDestino} de {itens.length} itens
                </strong>{" "}
                com divisão própria ({reais(somaComDestino)}):
              </p>
              <ul className="space-y-0.5">
                {itensPorCota.length > 0 && (
                  <li className="flex justify-between gap-3">
                    <span>Por cota — partes iguais ({itensPorCota.length})</span>
                    <span className="tabular">{reais(somaDe(itensPorCota))}</span>
                  </li>
                )}
                {itensPorHoras.length > 0 && (
                  <li className="flex justify-between gap-3">
                    <span>
                      Por horas voadas ({itensPorHoras.length}) —{" "}
                      {periodoInicio || periodoFim ? `${periodoInicio ? fmtData(periodoInicio) : "início do mês"} a ${periodoFim ? fmtData(periodoFim) : "fim do mês"}` : "mês da despesa"}
                    </span>
                    <span className="tabular">{reais(somaDe(itensPorHoras))}</span>
                  </li>
                )}
                {previaPorVoo.map(([quem, total]) => (
                  <li key={quem} className="flex justify-between gap-3">
                    <span>Voo — {quem}</span>
                    <span className="tabular">{reais(total)}</span>
                  </li>
                ))}
              </ul>
              {valorNota - somaComDestino > 0.004 && (
                <p className="text-marinho-300">
                  O resto ({reais(Math.max(0, valorNota - somaComDestino))}) segue o rateio escolhido acima ({rotuloCriterio(criterio).toLowerCase()}).
                </p>
              )}
            </div>
          )}
          {itens.length > 0 && (
            <div className="text-right text-sm">
              <p className={Math.abs(somaItens - valorNota) > 0.01 ? "text-atencao" : "text-marinho-300"}>
                Soma dos itens: <strong className="tabular">{reais(somaItens)}</strong>
                {Math.abs(somaItens - valorNota) > 0.01 ? ` · difere do valor da nota (${reais(valorNota)})` : " · bate com o valor da nota"}
                {descontoNumero > 0 ? ` · com o desconto, cada item cai na proporção e o total fica ${reais(valorPago)}` : ""}
              </p>
              {Math.abs(somaItens - valorNota) > 0.01 && (
                <Button type="button" variant="secundario" size="pequeno" className="mt-1" onClick={() => setValor(somaItens.toFixed(2).replace(".", ","))}>
                  usar a soma dos itens ({reais(somaItens)}) como valor da nota
                </Button>
              )}
            </div>
          )}
        </div>

        {!edicao && (
          <div className="space-y-1.5">
            <Label>Comprovante de pagamento (opcional)</Label>
            <ZonaDeArquivo
              onArquivo={tratarPagamento}
              ocupado={enviandoPagamento}
              compacta={Boolean(pagamento)}
              local
              titulo={
                pagamento
                  ? "Comprovante de pagamento anexado. Arquivo errado? Arraste outro ou escolha."
                  : "PIX, TED ou boleto pago: arraste aqui, escolha ou clique na área e cole (Ctrl+V)"
              }
              rodape="Também dá para anexar depois, na ficha da despesa."
            >
              {pagamento && <p className="text-xs text-ok">anexado</p>}
              {erroPagamento && <p className="text-xs text-erro">{erroPagamento}</p>}
            </ZonaDeArquivo>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="observacao">Observação</Label>
          <Textarea id="observacao" name="observacao" defaultValue={despesa?.observacao ?? ""} />
        </div>

        <Botao edicao={edicao} pendente={pendente} impedido={pagadoresNaoFecham} />
      </form>

      {podeApagar && despesa && (
        <div className="border-t border-marinho-100 pt-4 dark:border-marinho-300">
          {!confirmarApagar ? (
            <Button type="button" variant="fantasma" size="pequeno" onClick={() => setConfirmarApagar(true)}>
              <Trash2 /> Apagar esta despesa
            </Button>
          ) : (
            <form action={async () => { await apagarDespesa(despesa.id); }} className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-erro">Sai dos extratos; fica guardada com quem apagou e quando.</span>
              <Button type="submit" variant="destrutivo" size="pequeno">
                Confirmar
              </Button>
              <Button type="button" variant="secundario" size="pequeno" onClick={() => setConfirmarApagar(false)}>
                Cancelar
              </Button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
