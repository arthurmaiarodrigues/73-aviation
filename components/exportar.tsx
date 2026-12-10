"use client";

import { useEffect, useState } from "react";
import { Download, FileSpreadsheet, FileText, Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { MarcarVarios, type OpcaoDeMarcar } from "@/components/marcar-varios";
import { baixarPdf } from "@/lib/baixar-pdf";
import { cn } from "@/lib/utils";

/**
 * O "EXPORTAR" DE TODAS AS TELAS (06/12/2026, Arthur: "faz igual o app AMR,
 * aonde tem botão de exportar e depois marca filtro e tipo de arquivo").
 * Um botão abre a janela; nela se escolhe o recorte (período e os filtros da
 * tela) e o formato — Excel (link) ou PDF (buscado pelo código, lib/baixar-pdf:
 * recusa ou sessão vencida aparecem aqui, sem sair do app). Abre com o que já
 * está filtrado na tela. O molde é a janela de Voos (app/(app)/voos/exportar-voos.tsx).
 */

export type OpcaoExportar = { valor: string; rotulo: string };

export type CampoExportar =
  | { nome: string; rotulo: string; tipo: "select"; opcoes: OpcaoExportar[]; /** Rótulo da opção vazia; sem ele, não há opção vazia. */ todos?: string; valor?: string }
  /** Caixas de marcar um ou mais; a URL repete o nome. `todos` = rótulo de nenhuma marcada. */
  | { nome: string; rotulo: string; tipo: "varios"; opcoes: OpcaoDeMarcar[]; todos: string; valores: string[] }
  | { nome: string; rotulo: string; tipo: "text"; dica?: string; valor?: string };

export type AtalhoExportar = { rotulo: string; de: string; ate: string };

/**
 * `intervalo`: Tudo / Um mês / De … até (manda `de` e `ate`).
 * `mes`: um mês (manda `mes`); `opcional` acrescenta "todos os meses".
 * `meses`: de um mês até outro (manda `mes` e `ate`, AAAA-MM) — o Fechamento.
 */
export type PeriodoExportar =
  | { modo: "intervalo"; rotulo?: string; de?: string; ate?: string; atalhos?: AtalhoExportar[] }
  | { modo: "mes"; mes?: string; opcional?: boolean }
  | { modo: "meses"; mes?: string; ate?: string; atalhos?: AtalhoExportar[] };

type Props = {
  rota: string;
  titulo: string;
  descricao?: string;
  periodo?: PeriodoExportar;
  campos?: CampoExportar[];
  /** Vai junto sem aparecer na janela. */
  fixos?: Record<string, string | undefined>;
  rotuloBotao?: string;
  variante?: "secundario" | "fantasma" | "padrao";
};

export function Exportar(props: Props) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <Button type="button" variant={props.variante === "padrao" ? undefined : (props.variante ?? "secundario")} onClick={() => setAberta(true)}>
        <Download aria-hidden /> {props.rotuloBotao ?? "Exportar"}
      </Button>
      {aberta ? <Janela {...props} aoFechar={() => setAberta(false)} /> : null}
    </>
  );
}

const mesDeHoje = () => {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}`;
};
const ultimoDia = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, "0")}`;
};

type ModoIntervalo = "TUDO" | "MES" | "INTERVALO";

function Janela({ rota, titulo, descricao, periodo, campos = [], fixos = {}, aoFechar }: Props & { aoFechar: () => void }) {
  const ini = periodo?.modo === "intervalo" ? periodo : null;
  // Um mês inteiro na tela (do dia 1 ao último) abre como "Um mês".
  const mesInteiro = ini?.de && ini?.ate && ini.de.endsWith("-01") && ini.ate === ultimoDia(ini.de.slice(0, 7)) ? ini.de.slice(0, 7) : null;
  const [modo, setModo] = useState<ModoIntervalo>(mesInteiro ? "MES" : ini?.de || ini?.ate ? "INTERVALO" : "TUDO");
  const [mesIntervalo, setMesIntervalo] = useState(mesInteiro ?? mesDeHoje());
  const [de, setDe] = useState(ini?.de ?? "");
  const [ate, setAte] = useState(ini?.ate ?? "");
  const [mes, setMes] = useState(periodo?.modo === "mes" || periodo?.modo === "meses" ? (periodo.mes ?? (periodo.modo === "mes" && periodo.opcional ? "" : mesDeHoje())) : "");
  const [mesAte, setMesAte] = useState(periodo?.modo === "meses" ? (periodo.ate ?? "") : "");
  const [valores, setValores] = useState<Record<string, string>>(() => Object.fromEntries(campos.flatMap((c) => c.tipo === "varios" ? [] : [[c.nome, c.valor ?? (c.tipo === "select" && c.todos === undefined ? (c.opcoes[0]?.valor ?? "") : "")]])));
  const [marcados, setMarcados] = useState<Record<string, string[]>>(() => Object.fromEntries(campos.flatMap((c) => (c.tipo === "varios" ? [[c.nome, c.valores]] : []))));
  const [gerando, setGerando] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; podeInsistir: boolean } | null>(null);

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [aoFechar]);

  const consulta = new URLSearchParams();
  for (const [k, v] of Object.entries(fixos)) if (v) consulta.set(k, v);
  for (const [k, v] of Object.entries(valores)) if (v) consulta.set(k, v.trim());
  for (const [k, vs] of Object.entries(marcados)) for (const v of vs) consulta.append(k, v);
  let invertido = false;
  if (periodo?.modo === "intervalo") {
    if (modo === "MES" && mesIntervalo) {
      consulta.set("de", `${mesIntervalo}-01`);
      consulta.set("ate", ultimoDia(mesIntervalo));
    }
    if (modo === "INTERVALO") {
      if (de) consulta.set("de", de);
      if (ate) consulta.set("ate", ate);
      invertido = Boolean(de && ate && de > ate);
    }
  }
  if (periodo?.modo === "mes" && mes) consulta.set("mes", mes);
  if (periodo?.modo === "meses") {
    if (mes) consulta.set("mes", mes);
    if (mesAte && mesAte > mes) consulta.set("ate", mesAte);
    invertido = Boolean(mes && mesAte && mesAte < mes);
  }
  const faltaMes = (periodo?.modo === "mes" && !periodo.opcional && !mes) || (periodo?.modo === "meses" && !mes);
  const travado = invertido || faltaMes;
  const endereco = `${rota}${consulta.toString() ? `?${consulta.toString()}` : ""}`;

  async function pedirPdf(insistir = false) {
    setGerando(true);
    setAviso(null);
    const r = await baixarPdf(`${endereco}${endereco.includes("?") ? "&" : "?"}formato=pdf`, insistir);
    setGerando(false);
    if (r.ok) aoFechar();
    else setAviso({ texto: r.texto, podeInsistir: r.podeInsistir });
  }

  const opcoesModo: { valor: ModoIntervalo; rotulo: string }[] = [
    { valor: "TUDO", rotulo: "Tudo" },
    { valor: "MES", rotulo: "Um mês" },
    { valor: "INTERVALO", rotulo: "Período (de … até)" },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-marinho/60 p-4" onClick={aoFechar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-lg border border-marinho-100 bg-areia p-5 text-left dark:border-marinho-300 dark:bg-marinho-700"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{titulo}</h2>
            {descricao ? <p className="text-sm text-marinho-300">{descricao}</p> : null}
          </div>
          <button type="button" onClick={aoFechar} aria-label="Fechar" className="rounded p-1 text-marinho-300 hover:text-laranja-700">
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {periodo?.modo === "intervalo" ? (
            <fieldset>
              <legend className="text-xs font-medium">{periodo.rotulo ?? "Período"}</legend>
              <div className="mt-1 flex flex-wrap gap-2">
                {opcoesModo.map((o) => (
                  <label key={o.valor} className={cn("cursor-pointer rounded border px-3 py-2 text-sm", modo === o.valor ? "border-laranja bg-laranja/5 font-medium" : "border-marinho-100 dark:border-marinho-300")}>
                    <input type="radio" name="exp-modo" className="mr-2" checked={modo === o.valor} onChange={() => setModo(o.valor)} />
                    {o.rotulo}
                  </label>
                ))}
              </div>
              {modo === "MES" ? (
                <div className="mt-2 max-w-48">
                  <Input type="month" aria-label="Mês" value={mesIntervalo} onChange={(e) => setMesIntervalo(e.target.value)} />
                </div>
              ) : null}
              {modo === "INTERVALO" ? (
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
              {periodo.atalhos?.length ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-marinho-300">Atalhos:</span>
                  {periodo.atalhos.map((a) => {
                    const marcado = modo === "INTERVALO" && de === a.de && ate === a.ate;
                    return (
                      <button
                        key={a.rotulo}
                        type="button"
                        onClick={() => {
                          setModo("INTERVALO");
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
            </fieldset>
          ) : null}

          {periodo?.modo === "mes" ? (
            <div className="space-y-1">
              <Label htmlFor="exp-mes" className="text-xs">
                Mês
              </Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="exp-mes" type="month" className="max-w-48" value={mes} onChange={(e) => setMes(e.target.value)} />
                {periodo.opcional ? (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={!mes} onChange={(e) => setMes(e.target.checked ? "" : mesDeHoje())} /> Todos os meses
                  </label>
                ) : null}
              </div>
            </div>
          ) : null}

          {periodo?.modo === "meses" ? (
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs">
                De (mês)
                <Input type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
              </label>
              <label className="text-xs">
                Até (mês)
                <Input type="month" value={mesAte} onChange={(e) => setMesAte(e.target.value)} />
              </label>
              <p className="col-span-2 text-xs text-marinho-300">Deixe &quot;até&quot; em branco para um mês só.</p>
              {periodo.atalhos?.length ? (
                <div className="col-span-2 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-marinho-300">Atalhos:</span>
                  {periodo.atalhos.map((a) => {
                    const marcado = mes === a.de.slice(0, 7) && (mesAte || mes) === a.ate.slice(0, 7);
                    return (
                      <button
                        key={a.rotulo}
                        type="button"
                        onClick={() => {
                          setMes(a.de.slice(0, 7));
                          setMesAte(a.ate.slice(0, 7) === a.de.slice(0, 7) ? "" : a.ate.slice(0, 7));
                        }}
                        className={cn("rounded border px-2 py-1", marcado ? "border-laranja bg-laranja/10 font-semibold" : "border-marinho-100 hover:border-laranja dark:border-marinho-300")}
                      >
                        {a.rotulo}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}

          {invertido ? <p className="text-xs text-erro">A data de início está depois da data final.</p> : null}

          {campos.map((c) => c.tipo === "varios" ? (
            <fieldset key={c.nome}>
              <legend className="mb-1 text-xs font-medium">{c.rotulo}</legend>
              <MarcarVarios opcoes={c.opcoes} todos={c.todos} valor={marcados[c.nome] ?? []} aoMudar={(v) => setMarcados((m) => ({ ...m, [c.nome]: v }))} />
            </fieldset>
          ) : (
            <div key={c.nome} className="space-y-1">
              <Label htmlFor={`exp-${c.nome}`} className="text-xs">
                {c.rotulo}
              </Label>
              {c.tipo === "select" ? (
                <Select id={`exp-${c.nome}`} value={valores[c.nome] ?? ""} onChange={(e) => setValores((v) => ({ ...v, [c.nome]: e.target.value }))}>
                  {c.todos !== undefined ? <option value="">{c.todos}</option> : null}
                  {c.opcoes.map((o) => (
                    <option key={o.valor} value={o.valor}>
                      {o.rotulo}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input id={`exp-${c.nome}`} value={valores[c.nome] ?? ""} placeholder={c.dica} onChange={(e) => setValores((v) => ({ ...v, [c.nome]: e.target.value }))} />
              )}
            </div>
          ))}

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

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-marinho-100 pt-4 dark:border-marinho-300">
            <span className="mr-auto text-xs text-marinho-300">Tipo de arquivo:</span>
            <Button type="button" variant="fantasma" onClick={aoFechar}>
              Cancelar
            </Button>
            <Button asChild variant="secundario" className={cn(travado && "pointer-events-none opacity-50")}>
              <a href={endereco} onClick={() => setTimeout(aoFechar, 300)} data-visor="nao">
                <FileSpreadsheet aria-hidden /> Excel
              </a>
            </Button>
            <Button type="button" onClick={() => pedirPdf()} disabled={gerando || travado}>
              {gerando ? <Loader2 className="animate-spin" aria-hidden /> : <FileText aria-hidden />} PDF
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
