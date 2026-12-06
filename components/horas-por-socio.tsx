"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { horas as fmtHoras, reais } from "@/lib/formato";
import { cn } from "@/lib/utils";

export type AbaHoras = {
  chave: string;
  rotulo: string;
  /** Ex.: "01/07 a 30/09/2026" ou "desde 15/09/2026". */
  subtitulo: string;
  /** Meta do ciclo (intervalo da revisão) para mostrar "12,3 de 50 h". */
  meta: number | null;
  linhas: LinhaHoras[];
  /** Ciclo da última revisão feita (só nas abas de revisão). */
  anterior?: { subtitulo: string; linhas: LinhaHoras[] } | null;
  /** Aba "Período": as datas aparecem para escolher (o valor é o que está na tela agora). */
  periodo?: { de: string; ate: string };
  /** Aba "Período": atalhos (trimestre, ano, ciclo de cada revisão) que preenchem as datas e já mostram. */
  atalhos?: { rotulo: string; de: string; ate: string }[];
};

export type LinhaHoras = { socio_id: string; apelido: string; cor: string; horas: number; custo: number | null };

/**
 * Horas por sócio no Início, em abas: mês, trimestre e o ciclo de cada
 * revisão (desde a última execução do item do plano). Os dados vêm prontos
 * do servidor; aqui só se troca a aba.
 */
export function HorasPorSocio({ abas, meuSocioId, inicial }: { abas: AbaHoras[]; meuSocioId: string | null; inicial?: string }) {
  const [ativa, setAtiva] = useState(inicial ?? abas[0]?.chave);
  const aba = abas.find((a) => a.chave === ativa) ?? abas[0];
  if (!aba) return null;
  const total = aba.linhas.reduce((s, l) => s + l.horas, 0);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="flex flex-wrap gap-1" role="tablist">
            {abas.map((a) => (
              <button
                key={a.chave}
                type="button"
                role="tab"
                aria-selected={a.chave === aba.chave}
                onClick={() => setAtiva(a.chave)}
                className={cn(
                  "rounded px-3 py-1.5 text-sm font-semibold transition-colors",
                  a.chave === aba.chave ? "bg-marinho text-areia dark:bg-laranja" : "text-marinho-300 hover:bg-areia-200 dark:hover:bg-marinho-700",
                )}
              >
                {a.rotulo}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-marinho-300">{aba.subtitulo}</p>
        </div>
        <p className="tabular text-lg font-semibold">
          {fmtHoras(total)}
          {aba.meta !== null && <span className="text-sm font-normal text-marinho-300"> de {fmtHoras(aba.meta)}</span>}
        </p>
      </div>
      {aba.periodo && <EscolherPeriodo key={`${aba.periodo.de}-${aba.periodo.ate}`} de={aba.periodo.de} ate={aba.periodo.ate} atalhos={aba.atalhos ?? []} />}
      <div className="grid gap-3 sm:grid-cols-4">
        {aba.linhas.map((l) => {
          const pct = total > 0 ? (l.horas / total) * 100 : 0;
          return (
            <Card key={l.socio_id}>
              <CardHeader className="p-4">
                <div className="flex items-center gap-2">
                  <span className="size-3 rounded-full" style={{ background: l.cor }} />
                  <span className="text-sm font-semibold">{l.apelido}</span>
                  {l.socio_id === meuSocioId && <Badge variant="info">você</Badge>}
                </div>
                <CardTitle className="tabular text-xl">{fmtHoras(l.horas)}</CardTitle>
                <div className="h-1.5 w-full rounded bg-marinho-100 dark:bg-marinho-300">
                  <div className="h-1.5 rounded" style={{ width: `${pct}%`, background: l.cor }} />
                </div>
                <p className="text-xs text-marinho-300 tabular">
                  {pct.toFixed(0)} % do uso{l.custo !== null ? ` · ${reais(l.custo)} em rateios` : ""}
                </p>
              </CardHeader>
            </Card>
          );
        })}
      </div>
      {aba.anterior && <CicloAnterior subtitulo={aba.anterior.subtitulo} linhas={aba.anterior.linhas} />}
    </div>
  );
}

/** De … até: recalcula as horas no servidor sem sair do lugar na tela. */
function EscolherPeriodo({ de: deInicial, ate: ateInicial, atalhos }: { de: string; ate: string; atalhos: { rotulo: string; de: string; ate: string }[] }) {
  const router = useRouter();
  const [de, setDe] = useState(deInicial);
  const [ate, setAte] = useState(ateInicial);
  const [pendente, iniciar] = useTransition();
  const ver = (d: string, a: string) => iniciar(() => router.push(`/inicio?horas_de=${d}&horas_ate=${a}`, { scroll: false }));
  return (
    <>
      <form
        className="mb-3 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!de || !ate) return;
          ver(de, ate);
        }}
      >
        <label className="space-y-1 text-xs text-marinho-300">
          <span className="block">De</span>
          <Input type="date" value={de} onChange={(e) => setDe(e.target.value)} required className="h-10 w-auto" />
        </label>
        <label className="space-y-1 text-xs text-marinho-300">
          <span className="block">Até</span>
          <Input type="date" value={ate} onChange={(e) => setAte(e.target.value)} required className="h-10 w-auto" />
        </label>
        <Button type="submit" disabled={pendente}>
          {pendente && <Loader2 className="animate-spin" />}
          Ver
        </Button>
        <Link href={`/voos?de=${deInicial}&ate=${ateInicial}`} className="mb-2 text-sm font-semibold text-laranja-700 hover:underline">
          ver e exportar estes voos
        </Link>
      </form>
      {atalhos.length > 0 && (
        <div className="-mt-1 mb-3 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-marinho-300">Atalhos:</span>
          {atalhos.map((a) => {
            const marcado = deInicial === a.de && ateInicial === a.ate;
            return (
              <button
                key={a.rotulo}
                type="button"
                disabled={pendente}
                onClick={() => {
                  setDe(a.de);
                  setAte(a.ate);
                  ver(a.de, a.ate);
                }}
                className={cn("rounded border px-2 py-1", marcado ? "border-laranja bg-laranja/10 font-semibold" : "border-marinho-100 hover:border-laranja dark:border-marinho-300")}
              >
                {a.rotulo}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

function CicloAnterior({ subtitulo, linhas }: { subtitulo: string; linhas: LinhaHoras[] }) {
  const total = linhas.reduce((s, l) => s + l.horas, 0);
  return (
    <div className="mt-4 rounded-lg border border-marinho-100 p-4 dark:border-marinho-300">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-marinho-300">{subtitulo}</p>
        <p className="tabular text-sm font-semibold">{fmtHoras(total)}</p>
      </div>
      <ul className="grid gap-1 sm:grid-cols-4">
        {linhas.map((l) => (
          <li key={l.socio_id} className="flex items-center gap-2 text-sm">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: l.cor }} />
            <span className="flex-1 font-semibold">{l.apelido}</span>
            <span className="tabular">{fmtHoras(l.horas)}</span>
            <span className="tabular w-12 text-right text-marinho-300">{total > 0 ? ((l.horas / total) * 100).toFixed(0) : 0} %</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
