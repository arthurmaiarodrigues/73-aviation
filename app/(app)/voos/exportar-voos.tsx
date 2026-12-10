"use client";

import { useEffect, useState } from "react";
import { Download, FileSpreadsheet, FileText, Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { baixarPdf } from "@/lib/baixar-pdf";
import { cn } from "@/lib/utils";

/**
 * O "EXPORTAR" DOS VOOS (01/12/2026), no molde do app da AMR: uma janela com
 * o recorte (um ou mais sócios, mês ou período, natureza) e o formato (Excel ou PDF).
 * Abre com os filtros que já estão na tela. O PDF é buscado pelo código
 * (lib/baixar-pdf.ts): recusa ou sessão vencida aparecem aqui, sem sair do app.
 */

type Opcao = { valor: string; rotulo: string };
type Periodo = "TUDO" | "MES" | "INTERVALO";
type Agrupar = "" | "SOCIO" | "MES" | "SOCIO_MES";

const AGRUPAR: { valor: Agrupar; rotulo: string; explica: string }[] = [
  { valor: "", rotulo: "Sem agrupar", explica: "Os voos em ordem de data." },
  { valor: "SOCIO", rotulo: "Por sócio", explica: "Os voos de cada sócio, com a parte dele e o total." },
  { valor: "MES", rotulo: "Por mês", explica: "Os voos de cada mês, com o total do mês e de cada sócio." },
  { valor: "SOCIO_MES", rotulo: "Sócio e mês", explica: "Cada sócio mês a mês, com o total do mês e o do sócio." },
];

export type FiltrosDaTela = { socio?: string; conta?: string; mes?: string; de?: string; ate?: string; natureza?: string; aerodromo?: string; pendentes?: string };

export type AtalhoPeriodo = { rotulo: string; de: string; ate: string };

export function ExportarVoos({ socios, naturezas, atual, atalhos = [] }: { socios: Opcao[]; naturezas: Opcao[]; atual: FiltrosDaTela; atalhos?: AtalhoPeriodo[] }) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <Button variant="secundario" onClick={() => setAberta(true)}>
        <Download aria-hidden /> Exportar
      </Button>
      {aberta ? <Janela socios={socios} naturezas={naturezas} atual={atual} atalhos={atalhos} aoFechar={() => setAberta(false)} /> : null}
    </>
  );
}

function mesAtual() {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}`;
}

function Janela({ socios, naturezas, atual, atalhos, aoFechar }: { socios: Opcao[]; naturezas: Opcao[]; atual: FiltrosDaTela; atalhos: AtalhoPeriodo[]; aoFechar: () => void }) {
  // Vazio = todos os sócios. "Só os da sociedade" não combina com sócio marcado.
  const [marcados, setMarcados] = useState<string[]>(atual.socio && atual.socio !== "SOCIEDADE" ? [atual.socio] : []);
  const [sociedade, setSociedade] = useState(atual.socio === "SOCIEDADE");
  const [soPorConta, setSoPorConta] = useState(atual.conta === "1");
  const [periodo, setPeriodo] = useState<Periodo>(atual.mes ? "MES" : atual.de || atual.ate ? "INTERVALO" : "TUDO");
  const [mes, setMes] = useState(atual.mes ?? mesAtual());
  const [de, setDe] = useState(atual.de ?? "");
  const [ate, setAte] = useState(atual.ate ?? "");
  const [natureza, setNatureza] = useState(atual.natureza ?? "");
  const [agrupar, setAgrupar] = useState<Agrupar>("");
  const [gerando, setGerando] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; podeInsistir: boolean } | null>(null);

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [aoFechar]);

  const varios = marcados.length > 1;
  function alternar(id: string) {
    setSociedade(false);
    setMarcados((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  }
  const invertido = periodo === "INTERVALO" && Boolean(de && ate && de > ate);

  const consulta = new URLSearchParams();
  if (sociedade) consulta.set("socio", "SOCIEDADE");
  for (const id of marcados) consulta.append("socio", id);
  if (marcados.length > 0 && soPorConta) consulta.set("conta", "1");
  if (periodo === "MES" && mes) consulta.set("mes", mes);
  if (periodo === "INTERVALO") {
    if (de) consulta.set("de", de);
    if (ate) consulta.set("ate", ate);
  }
  if (natureza) consulta.set("natureza", natureza);
  if (agrupar) consulta.set("agrupar", agrupar);
  // O que está na tela e a janela não mostra segue junto.
  if (atual.aerodromo) consulta.set("aerodromo", atual.aerodromo);
  if (atual.pendentes) consulta.set("pendentes", atual.pendentes);
  const endereco = `/voos/exportar?${consulta.toString()}`;

  async function pedirPdf(insistir = false) {
    setGerando(true);
    setAviso(null);
    const r = await baixarPdf(`${endereco}${consulta.toString() ? "&" : ""}formato=pdf`, insistir);
    setGerando(false);
    if (r.ok) aoFechar();
    else setAviso({ texto: r.texto, podeInsistir: r.podeInsistir });
  }

  const periodos: { valor: Periodo; rotulo: string }[] = [
    { valor: "TUDO", rotulo: "Desde o início" },
    { valor: "MES", rotulo: "Um mês" },
    { valor: "INTERVALO", rotulo: "Período (de … até)" },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-marinho/60 p-4" onClick={aoFechar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Exportar os voos"
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-lg border border-marinho-100 bg-areia p-5 dark:border-marinho-300 dark:bg-marinho-700"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Exportar os voos</h2>
            <p className="text-sm text-marinho-300">Uma coluna de horas por sócio, o resumo de cada um (as mesmas horas do Fechamento) e os dias que cada um ficou com o avião.</p>
          </div>
          <button type="button" onClick={aoFechar} aria-label="Fechar" className="rounded p-1 text-marinho-300 hover:text-laranja-700">
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <fieldset>
            <legend className="text-xs font-medium">Sócios (marque um ou mais)</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {[
                { id: "TODOS", rotulo: "Todos os sócios", marcado: !sociedade && marcados.length === 0, aoMudar: () => { setSociedade(false); setMarcados([]); } },
                ...socios.map((s) => ({ id: s.valor, rotulo: s.rotulo, marcado: marcados.includes(s.valor), aoMudar: () => alternar(s.valor) })),
                { id: "SOCIEDADE", rotulo: "Só os voos por conta da sociedade", marcado: sociedade, aoMudar: () => { setSociedade(!sociedade); setMarcados([]); } },
              ].map((o) => (
                <label key={o.id} className={cn("cursor-pointer rounded border px-3 py-2 text-sm", o.marcado ? "border-laranja bg-laranja/5 font-medium" : "border-marinho-100 dark:border-marinho-300")}>
                  <input type="checkbox" className="mr-2" checked={o.marcado} onChange={o.aoMudar} />
                  {o.rotulo}
                </label>
              ))}
            </div>
            {marcados.length > 0 ? (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {[
                  { marcado: !soPorConta, aoMarcar: () => setSoPorConta(false), rotulo: varios ? "Todos em que eles têm parte" : "Todos em que ele tem parte", explica: `Os ${varios ? "deles" : "dele"}, os da sociedade (translado, teste) e os divididos — como no Fechamento.` },
                  { marcado: soPorConta, aoMarcar: () => setSoPorConta(true), rotulo: varios ? "Só os por conta deles" : "Só os por conta dele", explica: `Os voos lançados no nome ${varios ? "deles" : "dele"}.` },
                ].map((o) => (
                  <label key={o.rotulo} className={cn("cursor-pointer rounded border p-3 text-sm", o.marcado ? "border-laranja bg-laranja/5" : "border-marinho-100 dark:border-marinho-300")}>
                    <span className="flex items-center gap-2 font-medium">
                      <input type="radio" name="exp-conta" checked={o.marcado} onChange={o.aoMarcar} />
                      {o.rotulo}
                    </span>
                    <span className="mt-1 block text-xs text-marinho-300">{o.explica}</span>
                  </label>
                ))}
              </div>
            ) : null}
          </fieldset>

          <fieldset>
            <legend className="text-xs font-medium">Período</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {periodos.map((o) => (
                <label key={o.valor} className={cn("cursor-pointer rounded border px-3 py-2 text-sm", periodo === o.valor ? "border-laranja bg-laranja/5 font-medium" : "border-marinho-100 dark:border-marinho-300")}>
                  <input type="radio" name="exp-periodo" className="mr-2" checked={periodo === o.valor} onChange={() => setPeriodo(o.valor)} />
                  {o.rotulo}
                </label>
              ))}
            </div>
            {periodo === "MES" ? (
              <div className="mt-2 max-w-48">
                <Input type="month" aria-label="Mês" value={mes} onChange={(e) => setMes(e.target.value)} />
              </div>
            ) : null}
            {periodo === "INTERVALO" ? (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="text-xs">
                  De
                  <Input type="date" value={de} onChange={(e) => setDe(e.target.value)} />
                </label>
                <label className="text-xs">
                  Até
                  <Input type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
                </label>
              </div>
            ) : null}
            {atalhos.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-marinho-300">Atalhos:</span>
                {atalhos.map((a) => {
                  const marcado = periodo === "INTERVALO" && de === a.de && ate === a.ate;
                  return (
                    <button
                      key={a.rotulo}
                      type="button"
                      onClick={() => {
                        setPeriodo("INTERVALO");
                        setDe(a.de);
                        setAte(a.ate);
                      }}
                      className={cn("rounded border px-2 py-1", marcado ? "border-laranja bg-laranja/10 font-semibold" : "border-marinho-100 hover:border-laranja dark:border-marinho-300")}
                    >
                      {a.rotulo}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {invertido ? <p className="mt-1 text-xs text-erro">A data de início está depois da data final.</p> : null}
          </fieldset>

          <div className="space-y-1">
            <Label htmlFor="exp-natureza" className="text-xs">
              Natureza
            </Label>
            <Select id="exp-natureza" value={natureza} onChange={(e) => setNatureza(e.target.value)}>
              <option value="">Todas</option>
              {naturezas.map((n) => (
                <option key={n.valor} value={n.valor}>
                  {n.rotulo}
                </option>
              ))}
            </Select>
          </div>

          <fieldset>
            <legend className="text-xs font-medium">Agrupar</legend>
            <div className="mt-1 grid gap-2 sm:grid-cols-2">
              {AGRUPAR.map((o) => (
                <label key={o.valor || "nada"} className={cn("cursor-pointer rounded border p-3 text-sm", agrupar === o.valor ? "border-laranja bg-laranja/5" : "border-marinho-100 dark:border-marinho-300")}>
                  <span className="flex items-center gap-2 font-medium">
                    <input type="radio" name="exp-agrupar" checked={agrupar === o.valor} onChange={() => setAgrupar(o.valor)} />
                    {o.rotulo}
                  </span>
                  <span className="mt-1 block text-xs text-marinho-300">{o.explica}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {atual.aerodromo || atual.pendentes ? (
            <p className="text-xs text-marinho-300">
              Segue também o filtro da tela: {[atual.aerodromo ? `aeródromo ${atual.aerodromo}` : null, atual.pendentes ? "só pendentes" : null].filter(Boolean).join(" · ")}.
            </p>
          ) : null}

          {aviso ? (
            <div className="rounded border border-erro/40 bg-erro/5 p-3 text-sm">
              {aviso.texto}
              {aviso.podeInsistir ? (
                <button type="button" className="ml-2 font-semibold text-laranja-700 underline" onClick={() => pedirPdf(true)}>
                  gerar assim mesmo
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 border-t border-marinho-100 pt-4 dark:border-marinho-300">
            <Button variant="fantasma" onClick={aoFechar}>
              Cancelar
            </Button>
            <Button asChild variant="secundario" className={cn(invertido && "pointer-events-none opacity-50")}>
              <a href={endereco} onClick={() => setTimeout(aoFechar, 300)} data-visor="nao">
                <FileSpreadsheet aria-hidden /> Excel
              </a>
            </Button>
            <Button onClick={() => pedirPdf()} disabled={gerando || invertido}>
              {gerando ? <Loader2 className="animate-spin" aria-hidden /> : <FileText aria-hidden />} PDF
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
