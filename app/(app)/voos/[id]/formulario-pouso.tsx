"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { useEnvioSemLimpar } from "@/lib/use-envio";
import { Loader2, PlaneLanding } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/select";
import { Alerta } from "@/components/ui/alerta";
import { FotoHorimetro, type EstadoFoto } from "@/components/foto-horimetro";
import { SeletorAerodromo } from "@/components/seletor-aerodromo";
import { ListaEscalas } from "@/components/lista-escalas";
import { registrarPouso, type Resultado } from "../acoes";

const INICIAL: Resultado = { ok: true, mensagem: "" };

function Botao({ pendente }: { pendente?: boolean }) {
  const pending = useFormStatus().pending || Boolean(pendente);
  return (
    <Button type="submit" size="campo" disabled={pending}>
      {pending ? <Loader2 className="animate-spin" /> : <PlaneLanding />}
      {pending ? "Salvando…" : "Registrar pouso"}
    </Button>
  );
}

export function FormularioPouso({
  id,
  horimetroInicial,
  pernasConcluidas = 0,
  destino,
  escalas,
  horasPernas,
  combustivelPernas,
  aerodromos,
  observacao,
  leituraAutomatica,
  horaDecolagem,
  decolagemDe,
}: {
  id: string;
  /** horímetro da decolagem desta perna (o inicial do voo ou o do último pouso intermediário) */
  horimetroInicial: number | null;
  /** escalas já pousadas com horímetro próprio: a lista de escalas não é reeditada aqui */
  pernasConcluidas?: number;
  destino: string | null;
  escalas: string[];
  horasPernas: number[];
  combustivelPernas: number[];
  aerodromos: string[];
  observacao: string | null;
  leituraAutomatica: boolean;
  /** Hora da decolagem já registrada; se faltou, o formulário pede aqui. */
  horaDecolagem?: string | null;
  /** Voo com escala: a decolagem do último trecho ainda não foi anotada (sai de onde). */
  decolagemDe?: string | null;
}) {
  const [estado, aoEnviar, pendente] = useEnvioSemLimpar(registrarPouso, INICIAL);
  const [foto, setFoto] = useState<EstadoFoto>({ caminho: null, leitura: null, valor: "" });
  const [pousos, setPousos] = useState(String(escalas.length + 1));

  return (
    <form onSubmit={aoEnviar} className="space-y-5">
      <input type="hidden" name="id" value={id} />
      {!estado.ok && estado.mensagem && <Alerta tom="erro">{estado.mensagem}</Alerta>}

      <FotoHorimetro
        nome="final"
        rotulo="Horímetro depois do pouso"
        esperado={horimetroInicial}
        rotuloArquivo="HORIMETRO - FINAL"
        estado={foto}
        aoMudar={setFoto}
        leituraAutomatica={leituraAutomatica}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        {!horaDecolagem && (
          <div className="space-y-1.5">
            <Label htmlFor="hora_decolagem">Hora da decolagem</Label>
            <Input id="hora_decolagem" name="hora_decolagem" type="time" required className="h-12 text-lg tabular" />
          </div>
        )}
        {horaDecolagem && decolagemDe && (
          <div className="space-y-1.5">
            <Label htmlFor="hora_decolagem_perna">Hora da decolagem de {decolagemDe}</Label>
            <Input id="hora_decolagem_perna" name="hora_decolagem_perna" type="time" required className="h-12 text-lg tabular" />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="hora_pouso">Hora do pouso</Label>
          <Input id="hora_pouso" name="hora_pouso" type="time" required className="h-12 text-lg tabular" />
          <p className="text-xs text-marinho-300">É esse tempo, da decolagem ao pouso, que conta para a revisão.</p>
        </div>
        <SeletorAerodromo nome="destino" rotulo="Destino" opcoes={aerodromos} valorInicial={destino ?? ""} />
        {pernasConcluidas === 0 && <ListaEscalas opcoes={aerodromos} iniciais={escalas} horasIniciais={horasPernas} combustivelIniciais={combustivelPernas} aoMudar={(n) => setPousos(String(n + 1))} />}
        <div className="space-y-1.5">
          <Label htmlFor="combustivel_final_l">Combustível no pouso (L)</Label>
          <Input id="combustivel_final_l" name="combustivel_final_l" inputMode="decimal" placeholder="ex.: 125" className="h-12 tabular" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pousos">Pousos</Label>
          <Input id="pousos" name="pousos" type="number" min={0} value={pousos} onChange={(e) => setPousos(e.target.value)} className="h-12 tabular" />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="observacao">Observação</Label>
        <Textarea id="observacao" name="observacao" defaultValue={observacao ?? ""} />
      </div>

      <Botao pendente={pendente} />
    </form>
  );
}
