"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { useEnvioSemLimpar } from "@/lib/use-envio";
import { ChevronDown, Loader2, PlaneLanding, PlaneTakeoff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, Textarea } from "@/components/ui/select";
import { Alerta } from "@/components/ui/alerta";
import { FotoHorimetro, type EstadoFoto } from "@/components/foto-horimetro";
import { SeletorAerodromo } from "@/components/seletor-aerodromo";
import { EscalasSimples } from "@/components/escalas-simples";
import { NATUREZAS, ROTULO_NATUREZA, ehUsoComum, type NaturezaVoo, type Perfil } from "@/lib/tipos";
import { horas as fmtHoras, horasHm, horimetro as fmtHorimetro, lerNumero, minutosDeVoo, minutosHm, tempoDeVoo } from "@/lib/formato";
import { cn } from "@/lib/utils";
import { salvarVoo, type Resultado } from "../acoes";
import { DivisaoLancamento } from "./divisao-lancamento";

const INICIAL: Resultado = { ok: true, mensagem: "" };
const VAZIA: EstadoFoto = { caminho: null, leitura: null, valor: "" };

const lerHorimetro = (v: string): number | null => lerNumero(v);

function Botao({ rotulo, impedido, erro, aviso, pendente }: { rotulo: string; impedido?: string; erro?: string | null; aviso?: string | null; pendente?: boolean }) {
  const pending = useFormStatus().pending || Boolean(pendente);
  return (
    <>
      {impedido && <Alerta tom="atencao">{impedido}</Alerta>}
      {/* A recusa aparece junto do botão: no celular o topo do formulário fica fora da vista. */}
      {!pending && erro && <Alerta tom="erro">{erro}</Alerta>}
      {aviso && <Alerta tom="atencao">{aviso}</Alerta>}
    <Button type="submit" size="campo" disabled={pending || Boolean(impedido)}>
      {pending ? <Loader2 className="animate-spin" /> : rotulo.startsWith("Decolei") ? <PlaneTakeoff /> : <PlaneLanding />}
      {pending ? "Salvando…" : rotulo}
    </Button>
    </>
  );
}

/**
 * Registro do voo no formato do diário de bordo: ida (data, origem, destino,
 * horímetro inicial e final) e volta (idem), juntas ou separadas. Cada
 * trecho vira um voo com a própria data. Horímetro final vazio = "ainda
 * estou voando": o voo fica aberto e o pouso é registrado pelo Início.
 */
export function FormularioVoo({
  perfil,
  pilotoFixo,
  socioLogadoId,
  socios,
  pilotos,
  pilotoLogadoId,
  aerodromos,
  base,
  ultimoHorimetro,
  hoje,
  dataInicial,
  destinoInicial,
  origemInicial,
  naturezaInicial,
  leituraAutomatica,
}: {
  perfil: Perfil;
  /** Piloto contratado logado: o piloto do voo é ele, sem escolher. */
  pilotoFixo: boolean;
  socioLogadoId: string | null;
  socios: { id: string; apelido: string }[];
  pilotos: { id: string; nome: string; socio_id: string | null }[];
  pilotoLogadoId: string | null;
  aerodromos: string[];
  base: string;
  ultimoHorimetro: number | null;
  hoje: string;
  /** Vindo de uma reserva sem voo: data e destino já preenchidos. */
  dataInicial?: string;
  destinoInicial?: string;
  /** Onde o avião está (destino do último voo); fora da base é de lá que decola. */
  origemInicial?: string;
  naturezaInicial?: NaturezaVoo;
  leituraAutomatica: boolean;
}) {
  const [estado, aoEnviar, pendente] = useEnvioSemLimpar(salvarVoo, INICIAL);
  const [natureza, setNatureza] = useState<NaturezaVoo>(naturezaInicial ?? "PARTICULAR");
  const foraDaBase = Boolean(origemInicial && origemInicial !== base);
  // Fora da base o trecho pendente é só a volta; na base, ida e volta juntas por padrão.
  const [comVolta, setComVolta] = useState(!foraDaBase);
  const [semHorimetro, setSemHorimetro] = useState(false);
  const [fotoInicial, setFotoInicial] = useState<EstadoFoto>(VAZIA);
  const [horimetroFimIda, setHorimetroFimIda] = useState("");
  const [horimetroIniVolta, setHorimetroIniVolta] = useState("");
  // Horários do diário de bordo: é o tempo da decolagem ao pouso que conta para a revisão.
  const [horaDecolagem, setHoraDecolagem] = useState("");
  const [horaPouso, setHoraPouso] = useState("");
  const [horaDecolagemVolta, setHoraDecolagemVolta] = useState("");
  const [horaPousoVolta, setHoraPousoVolta] = useState("");
  const [fotoFinalVolta, setFotoFinalVolta] = useState<EstadoFoto>(VAZIA);
  const [origem, setOrigem] = useState(origemInicial ?? base);
  const [destino, setDestino] = useState(destinoInicial ?? "");
  const [dataIda, setDataIda] = useState(dataInicial ?? hoje);
  const [dataVolta, setDataVolta] = useState(dataInicial ?? hoje);
  const [pousos, setPousos] = useState("1");
  const [horasDigitadas, setHorasDigitadas] = useState("");
  const [qtdEscalas, setQtdEscalas] = useState(0);
  const [socioSel, setSocioSel] = useState(socioLogadoId ?? "");
  const dividir = socioSel === "DIVIDIR";
  // divisão no lançamento: o que ainda impede salvar (null = ok)
  const [erroDivisao, setErroDivisao] = useState<string | null>(null);
  const [detalhes, setDetalhes] = useState(false);
  // Campo obrigatório vazio: o navegador barra o envio; aqui diz qual é.
  const [faltando, setFaltando] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const erroServidor = !estado.ok && estado.mensagem ? estado.mensagem : null;
  useEffect(() => {
    if (erroServidor) formRef.current?.querySelector("[data-erro-voo]")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [estado, erroServidor]);

  const usoComum = ehUsoComum(natureza);
  const hIni = lerHorimetro(fotoInicial.valor);
  const hFimIda = lerHorimetro(horimetroFimIda);
  const hIniVolta = lerHorimetro(horimetroIniVolta) ?? hFimIda;
  const hFimVolta = lerHorimetro(fotoFinalVolta.valor);
  const horasIda = hIni !== null && hFimIda !== null && hFimIda >= hIni ? Math.round((hFimIda - hIni) * 10) / 10 : null;
  const horasVolta = hIniVolta !== null && hFimVolta !== null && hFimVolta >= hIniVolta ? Math.round((hFimVolta - hIniVolta) * 10) / 10 : null;
  const tempoIda = tempoDeVoo(horaDecolagem, horaPouso);
  const tempoVolta = tempoDeVoo(horaDecolagemVolta, horaPousoVolta);
  // O relógio como ele é (0h15) e, entre parênteses, o décimo que conta (0,3 h).
  const relogioIda = `${minutosHm(minutosDeVoo(horaDecolagem, horaPouso))} (${fmtHoras(tempoIda)})`;
  const relogioVolta = `${minutosHm(minutosDeVoo(horaDecolagemVolta, horaPousoVolta))} (${fmtHoras(tempoVolta)})`;

  // Tempo de voo já conhecido (relógio) — só para a prévia da divisão.
  const horasDoVoo = Math.round(((tempoIda ?? 0) + (comVolta ? (tempoVolta ?? 0) : 0)) * 10) / 10;

  // A volta só conta quando tem algo preenchido: na base o formulário abre em
  // "Ida e volta", e quem só está decolando lança só a ida ("Decolei").
  const voltaInformada = comVolta && Boolean(horaDecolagemVolta || horaPousoVolta || hFimVolta !== null || horimetroIniVolta.trim());
  const aberto = voltaInformada ? hFimVolta === null && !horaPousoVolta : hFimIda === null && !horaPouso;
  const rotuloBotao = semHorimetro ? "Registrar voo antigo" : aberto ? (voltaInformada ? "Registrar ida e decolei na volta" : "Decolei") : voltaInformada ? "Registrar ida e volta" : "Registrar voo";

  return (
    <form
      ref={formRef}
      onSubmit={aoEnviar}
      className="space-y-6"
      onInvalidCapture={(e) => {
        const campo = e.target as HTMLInputElement;
        const rotulo = campo.id ? formRef.current?.querySelector(`label[for="${campo.id}"]`)?.textContent : null;
        setFaltando(rotulo ? `Falta preencher: ${rotulo}.` : "Falta preencher um campo obrigatório.");
      }}
      onChange={() => setFaltando(null)}
      onSubmitCapture={() => setFaltando(null)}
    >
      {erroServidor && <Alerta tom="erro">{erroServidor}</Alerta>}
      <input type="hidden" name="volta" value={comVolta && !semHorimetro ? "on" : ""} />
      <input type="hidden" name="pousos" value={detalhes ? pousos : String(qtdEscalas + 1)} />

      {/* Junto ou separado */}
      {!semHorimetro && (
        <div className="grid grid-cols-2 gap-2 rounded-lg bg-areia-200 p-1 dark:bg-marinho-700">
          {(
            [
              [true, "Ida e volta"],
              [false, "Só um trecho"],
            ] as const
          ).map(([v, r]) => (
            <button
              key={r}
              type="button"
              onClick={() => setComVolta(v)}
              className={cn("h-11 rounded-md text-sm font-semibold transition", comVolta === v ? "bg-laranja text-marinho shadow" : "text-marinho-300 hover:text-marinho dark:hover:text-areia")}
            >
              {r}
            </button>
          ))}
        </div>
      )}

      {/* IDA */}
      <fieldset className="space-y-4 rounded-lg border border-marinho-100 p-4 dark:border-marinho-300">
        <legend className="px-1 text-sm font-semibold">{comVolta ? "Ida" : "Voo"}</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="data">Data</Label>
            <Input
              id="data"
              name="data"
              type="date"
              value={dataIda}
              onChange={(e) => {
                setDataIda(e.target.value);
                if (e.target.value > dataVolta) setDataVolta(e.target.value);
              }}
              required
              className="h-12"
            />
          </div>
          <SeletorAerodromo nome="origem" rotulo="Origem" opcoes={aerodromos} valorInicial={origemInicial ?? base} aoMudar={setOrigem} obrigatorio />
          <SeletorAerodromo nome="destino" rotulo="Destino" opcoes={aerodromos} valorInicial={destinoInicial ?? ""} aoMudar={setDestino} obrigatorio />
        </div>
        <EscalasSimples nome="escala" opcoes={aerodromos} aoMudar={(n) => { setQtdEscalas(n); setPousos(String(n + 1)); }} />

        {!semHorimetro ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <FotoHorimetro
              nome="inicial"
              rotulo="Horímetro na decolagem"
              esperado={ultimoHorimetro}
              rotuloArquivo="HORIMETRO - INICIAL"
              estado={fotoInicial}
              aoMudar={setFotoInicial}
              leituraAutomatica={leituraAutomatica}
            />
            <div className="space-y-1.5">
              <Label htmlFor="horimetro_final">Horímetro no pouso{comVolta ? ` em ${destino || "…"}` : ""}</Label>
              <Input
                id="horimetro_final"
                name="horimetro_final"
                inputMode="decimal"
                placeholder={hIni !== null ? fmtHorimetro(hIni) : "0000,0"}
                value={horimetroFimIda}
                onChange={(e) => setHorimetroFimIda(e.target.value)}
                className="h-12 text-lg font-semibold tabular"
              />
              <p className={cn("text-xs", hFimIda !== null && hIni !== null && hFimIda < hIni ? "text-erro" : "text-marinho-300")}>
                {horasIda !== null ? `${horasHm(horasIda)} de voo` : hFimIda !== null && hIni !== null ? "Tem de ser maior que o da decolagem." : comVolta ? "Opcional. Sem ele, ida e volta entram como um voo só, com as horas totais." : "Vazio = ainda estou voando; o pouso é registrado depois pelo Início."}
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5 rounded-lg border border-atencao/40 bg-atencao/10 p-4">
            <Label htmlFor="horas_informadas">Horas voadas (sem horímetro)</Label>
            <Input
              id="horas_informadas"
              name="horas_informadas"
              inputMode="decimal"
              placeholder="1,5"
              value={horasDigitadas}
              onChange={(e) => setHorasDigitadas(e.target.value)}
              className="h-12 text-lg tabular"
              required
            />
            <p className="text-xs text-atencao">
O voo fica marcado como pendente de horímetro até o administrador conferir.
            </p>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="hora_decolagem">Hora da decolagem</Label>
            <Input
              id="hora_decolagem"
              name="hora_decolagem"
              type="time"
              value={horaDecolagem}
              onChange={(e) => setHoraDecolagem(e.target.value)}
              required={!semHorimetro}
              className="h-12 text-lg tabular"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hora_pouso">Hora do pouso{comVolta ? ` em ${destino || "…"}` : ""}</Label>
            <Input
              id="hora_pouso"
              name="hora_pouso"
              type="time"
              value={horaPouso}
              onChange={(e) => setHoraPouso(e.target.value)}
              required={!semHorimetro && (hFimIda !== null || voltaInformada)}
              className="h-12 text-lg tabular"
            />
            <p className={cn("text-xs", tempoIda !== null && horasIda !== null && Math.abs(tempoIda - horasIda) > 0.2 ? "text-atencao" : "text-marinho-300")}>
              {tempoIda === null
                ? comVolta && !voltaInformada
                  ? "Só decolando? Deixe a volta em branco: o voo fica em aberto e o pouso entra pelo Início."
                  : "É esse tempo, da decolagem ao pouso, que conta para a revisão."
                : horasIda !== null && Math.abs(tempoIda - horasIda) > 0.2
                  ? `${relogioIda} no relógio e ${fmtHoras(horasIda)} no horímetro — confira.`
                  : `${relogioIda} da decolagem ao pouso.`}
            </p>
          </div>
        </div>
        {ultimoHorimetro !== null && !semHorimetro && (
          <p className="text-xs text-marinho-300">
            Último registrado: <strong className="tabular">{fmtHorimetro(ultimoHorimetro)}</strong>
          </p>
        )}
      </fieldset>

      {/* VOLTA */}
      {comVolta && !semHorimetro && (
        <fieldset className="space-y-4 rounded-lg border border-marinho-100 p-4 dark:border-marinho-300">
          <legend className="px-1 text-sm font-semibold">Volta</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="data_volta">Data</Label>
              <Input
                id="data_volta"
                name="data_volta"
                type="date"
                value={dataVolta}
                onChange={(e) => setDataVolta(e.target.value)}
                min={dataIda || undefined}
                required
                className="h-12"
              />
            </div>
            <SeletorAerodromo key={`ov-${destino}`} nome="origem_volta" rotulo="Origem" opcoes={aerodromos} valorInicial={destino} obrigatorio />
            <SeletorAerodromo key={`dv-${origem}`} nome="destino_volta" rotulo="Destino" opcoes={aerodromos} valorInicial={origem} obrigatorio />
          </div>
          <EscalasSimples nome="escala_volta" opcoes={aerodromos} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="horimetro_inicial_volta">Horímetro na decolagem</Label>
              <Input
                id="horimetro_inicial_volta"
                name="horimetro_inicial_volta"
                inputMode="decimal"
                placeholder={hFimIda !== null ? fmtHorimetro(hFimIda) : "0000,0"}
                value={horimetroIniVolta}
                onChange={(e) => setHorimetroIniVolta(e.target.value)}
                className="h-12 text-lg font-semibold tabular"
              />
              <p className="text-xs text-marinho-300">{hFimIda !== null ? `Vazio = o mesmo do pouso da ida (${fmtHorimetro(hFimIda)}).` : "Opcional."}</p>
            </div>
            <div>
              <FotoHorimetro
                nome="final"
                campo="final_volta"
                rotulo="Horímetro no pouso"
                esperado={hIniVolta}
                rotuloArquivo="HORIMETRO - FINAL"
                estado={fotoFinalVolta}
                aoMudar={setFotoFinalVolta}
                obrigatoria={false}
                leituraAutomatica={leituraAutomatica}
              />
              <p className="mt-1 text-xs text-marinho-300">{horasVolta !== null ? `${horasHm(horasVolta)} de voo · total ${horasHm(Math.round(((horasIda ?? 0) + horasVolta) * 10) / 10)}` : hFimVolta !== null && hIni !== null && hFimVolta >= hIni && hFimIda === null ? `${horasHm(Math.round((hFimVolta - hIni) * 10) / 10)} no total (ida e volta)` : "Vazio = ainda vou voltar; o pouso é registrado depois pelo Início."}</p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="hora_decolagem_volta">Hora da decolagem</Label>
              <Input
                id="hora_decolagem_volta"
                name="hora_decolagem_volta"
                type="time"
                value={horaDecolagemVolta}
                onChange={(e) => setHoraDecolagemVolta(e.target.value)}
                required={voltaInformada}
                className="h-12 text-lg tabular"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hora_pouso_volta">Hora do pouso</Label>
              <Input
                id="hora_pouso_volta"
                name="hora_pouso_volta"
                type="time"
                value={horaPousoVolta}
                onChange={(e) => setHoraPousoVolta(e.target.value)}
                required={hFimVolta !== null}
                className="h-12 text-lg tabular"
              />
              <p className={cn("text-xs", tempoVolta !== null && horasVolta !== null && Math.abs(tempoVolta - horasVolta) > 0.2 ? "text-atencao" : "text-marinho-300")}>
                {tempoVolta === null
                  ? "Da decolagem ao pouso."
                  : horasVolta !== null && Math.abs(tempoVolta - horasVolta) > 0.2
                    ? `${relogioVolta} no relógio e ${fmtHoras(horasVolta)} no horímetro — confira.`
                    : `${relogioVolta} da decolagem ao pouso.`}
              </p>
            </div>
          </div>
        </fieldset>
      )}

      {/* Por conta de + piloto */}
      <div className={pilotoFixo ? "space-y-1.5" : "grid gap-4 sm:grid-cols-2"}>
      <div className="space-y-1.5">
        <Label htmlFor="socio_id">Por conta de</Label>
        {usoComum ? (
          <p className="flex h-12 items-center rounded border border-marinho-100 bg-areia-200 px-3 text-sm text-marinho-300 dark:border-marinho-300 dark:bg-marinho-700">
            Sociedade — horas divididas entre os sócios
          </p>
        ) : (
          <>
            <Select
              id="socio_id"
              name={dividir ? undefined : "socio_id"}
              value={socioSel}
              onChange={(e) => setSocioSel(e.target.value)}
              required={!dividir}
              className="h-12"
            >
              <option value="" disabled>
                Escolha…
              </option>
              {socios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.apelido}
                </option>
              ))}
              <option value="DIVIDIR">DIVIDIR ENTRE SÓCIOS…</option>
            </Select>
            {dividir && (
              <DivisaoLancamento
                socios={socios.map((s) => ({ id: s.id, apelido: s.apelido }))}
                socioInicial={socioLogadoId ?? null}
                horasDoVoo={horasDoVoo}
                onSituacao={setErroDivisao}
              />
            )}
          </>
        )}
      </div>
      {!pilotoFixo && (
        <div className="space-y-1.5">
          <Label htmlFor="piloto_id">Piloto</Label>
          <Select id="piloto_id" name="piloto_id" defaultValue={pilotoLogadoId ?? ""} required className="h-12">
            <option value="" disabled>
              Quem voou?
            </option>
            {pilotos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
          </Select>
        </div>
      )}
      </div>

      {/* Mais detalhes */}
      <button type="button" onClick={() => setDetalhes((d) => !d)} className="flex items-center gap-1 text-sm font-semibold text-laranja-700">
        <ChevronDown className={`size-4 transition-transform ${detalhes ? "rotate-180" : ""}`} /> {detalhes ? "menos detalhes" : "mais detalhes (natureza, combustível, pousos, observação)"}
      </button>

      <div className={detalhes ? "space-y-4" : "hidden"}>
        {perfil === "admin" && (
          <label className="flex items-center gap-2 text-sm text-marinho-300">
            <input type="checkbox" checked={semHorimetro} onChange={(e) => setSemHorimetro(e.target.checked)} />
            Voo antigo, sem foto do horímetro (digitar só as horas)
          </label>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="natureza">Natureza do voo</Label>
            <Select id="natureza" name="natureza" value={natureza} onChange={(e) => setNatureza(e.target.value as NaturezaVoo)} className="h-12">
              {NATUREZAS.map((n) => (
                <option key={n} value={n}>
                  {ROTULO_NATUREZA[n]}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="combustivel_inicial_l">Combustível na decolagem (L)</Label>
            <Input id="combustivel_inicial_l" name="combustivel_inicial_l" inputMode="decimal" placeholder="ex.: 195" className="h-12 tabular" />
            <p className="text-xs text-marinho-300">Sem a leitura, o consumo é estimado pelo consumo médio.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="combustivel_final_l">Combustível no pouso (L)</Label>
            <Input id="combustivel_final_l" name="combustivel_final_l" inputMode="decimal" placeholder="ex.: 125" className="h-12 tabular" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pousos_edit">Pousos {comVolta ? "(na ida)" : ""}</Label>
            <Input id="pousos_edit" type="number" min={0} value={pousos} onChange={(e) => setPousos(e.target.value)} className="h-12 tabular" />
            <p className="text-xs text-marinho-300">Ajuste se fez toque-e-arremetida.</p>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="observacao">Observação</Label>
          <Textarea id="observacao" name="observacao" placeholder="Opcional" />
        </div>
      </div>

      <div data-erro-voo className="space-y-3">
        <Botao pendente={pendente} rotulo={rotuloBotao} impedido={dividir && erroDivisao ? erroDivisao : undefined} erro={erroServidor} aviso={faltando} />
      </div>
    </form>
  );
}
