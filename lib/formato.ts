/** Formatação pt-BR — usar sempre estas funções, nunca toLocaleString solto. */

const MOEDA = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const DECIMAL_1 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const INTEIRO = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

const DATA = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
const MES = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });

function numero(valor: number | string | null | undefined): number | null {
  const n = typeof valor === "string" ? Number(valor) : valor;
  if (n === null || n === undefined || Number.isNaN(n)) return null;
  return n;
}

/** R$ 1.234,56 — negativos com sinal, nunca com parênteses. */
export function reais(valor: number | string | null | undefined): string {
  const n = numero(valor);
  return n === null ? "—" : MOEDA.format(n);
}

/** Horímetro: 1.131,7 (sempre um décimo). */
export function horimetro(valor: number | string | null | undefined): string {
  const n = numero(valor);
  return n === null ? "—" : DECIMAL_1.format(n);
}

/** Horas: 4,4 h */
export function horas(valor: number | string | null | undefined): string {
  const n = numero(valor);
  return n === null ? "—" : `${DECIMAL_1.format(n)} h`;
}

/** Litros: 115 L (inteiro quando é inteiro, senão um décimo). */
export function litros(valor: number | string | null | undefined): string {
  const n = numero(valor);
  if (n === null) return "—";
  return `${Number.isInteger(n) ? INTEIRO.format(n) : DECIMAL_1.format(n)} L`;
}

/** 12,5 % */
export function percentual(valor: number | string | null | undefined, casas = 1): string {
  const n = numero(valor);
  return n === null
    ? "—"
    : `${n.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })} %`;
}

/** DD/MM/AAAA a partir de "AAAA-MM-DD" ou Date. */
export function data(valor: string | Date | null | undefined): string {
  if (!valor) return "—";
  const d = typeof valor === "string" ? new Date(`${valor.slice(0, 10)}T00:00:00Z`) : valor;
  if (Number.isNaN(d.getTime())) return "—";
  return DATA.format(d);
}

/** "setembro de 2026" a partir de "AAAA-MM-01". */
export function mesPorExtenso(valor: string | null | undefined): string {
  const t = mesBruto(valor);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function mesBruto(valor: string | null | undefined): string {
  if (!valor) return "—";
  const d = new Date(`${valor.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "—";
  return MES.format(d);
}

/** Hoje em "AAAA-MM-DD" no fuso da Bahia. */
export function hoje(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "America/Bahia" });
}

/** Trimestre civil de uma data: início, fim e rótulo "3º trimestre de 2026". */
export function trimestreDe(dataIso: string): { inicio: string; fim: string; rotulo: string } {
  const ano = Number(dataIso.slice(0, 4));
  const mes = Number(dataIso.slice(5, 7));
  const n = Math.floor((mes - 1) / 3) + 1;
  const m0 = (n - 1) * 3 + 1;
  const ultimo = new Date(Date.UTC(ano, m0 + 2, 0)).getUTCDate();
  const dd = (x: number) => String(x).padStart(2, "0");
  return { inicio: `${ano}-${dd(m0)}-01`, fim: `${ano}-${dd(m0 + 2)}-${dd(ultimo)}`, rotulo: `${n}º trimestre de ${ano} (${dd(m0)}/${ano} a ${dd(m0 + 2)}/${ano})` };
}

/** Primeiro dia do mês de uma data "AAAA-MM-DD". */
export function inicioDoMes(dataIso: string): string {
  return `${dataIso.slice(0, 7)}-01`;
}

/** Todo cadastro de texto é salvo em CAIXA ALTA e sem espaços duplos. */
export function caixaAlta(texto: string): string {
  return texto.trim().replace(/\s+/g, " ").toLocaleUpperCase("pt-BR");
}

/** "1:30" → 1.5; "1,5" → 1.5. Horas de perna aceitam h:mm ou decimal. */
export function lerHorasHm(texto: FormDataEntryValue | string | null | undefined): number | null {
  if (texto === null || texto === undefined) return null;
  const t = String(texto).trim();
  const m = t.match(/^(\d{1,3})[:h](\d{1,2})$/i);
  if (m) {
    const min = Number(m[2]);
    if (min >= 60) return null;
    return decimosDaTabela(Number(m[1]) * 60 + min);
  }
  return lerNumero(t);
}

/** 1.5 → "1h30". */
export function horasHm(valor: number | null | undefined): string {
  if (valor === null || valor === undefined || !Number.isFinite(valor)) return "—";
  const total = Math.round(valor * 60);
  return `${Math.floor(total / 60)}h${String(total % 60).padStart(2, "0")}`;
}

/**
 * Número digitado → número. A MESMA leitura na tela e no servidor (antes a
 * tela tirava todos os pontos e o servidor os tratava como vírgula: "29.280"
 * aparecia R$ 29.280 e gravava R$ 29,28).
 *   · com vírgula, a vírgula é o decimal e os pontos são milhar: "1.131,7" → 1131,7;
 *   · só pontos em grupos de três ("1.500", "29.280", "1.234.567") → milhar;
 *   · um ponto com 1, 2 ou 4+ casas ("1131.7", "45.90") → decimal (teclado em inglês).
 */
export function lerNumero(texto: FormDataEntryValue | string | null | undefined): number | null {
  if (texto === null || texto === undefined) return null;
  const t = String(texto).trim().replace(/\s/g, "").replace(/^R\$/i, "");
  if (!t) return null;
  const normalizado = t.includes(",")
    ? t.replace(/\./g, "").replace(",", ".")
    : /^-?\d{1,3}(\.\d{3})+$/.test(t)
      ? t.replace(/\./g, "")
      : t;
  const n = Number(normalizado);
  return Number.isFinite(n) ? n : null;
}

/** "18/09/2026" ou "18/09 → 19/09/2026" quando a volta foi noutro dia. */
export function periodoVoo(v: { data: string; data_volta: string | null }): string {
  if (!v.data_volta || v.data_volta === v.data) return data(v.data);
  return `${data(v.data).slice(0, 5)} → ${data(v.data_volta)}`;
}

/** "Vitória" → "VITORIA": caixa alta sem acento, para comparar e procurar texto. */
export function semAcento(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
}

/** Minutos exatos da decolagem ao pouso ("16:08"→"16:23" = 15). Pouso "antes" = virou o dia. */
export function minutosDeVoo(decolagem: string | null, pouso: string | null): number | null {
  if (!decolagem || !pouso) return null;
  const hhmm = /^\d{2}:\d{2}/;
  if (!hhmm.test(decolagem) || !hhmm.test(pouso)) return null;
  const min = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
  let diferenca = min(pouso) - min(decolagem);
  if (diferenca < 0) diferenca += 24 * 60;
  return diferenca;
}

/**
 * Minutos → décimos de hora pela TABELA DE CONVERSÃO do diário de bordo
 * (a do papel, 08/12/2026): 0–3 min = 0,0 · 4–9 = 0,1 · 10–15 = 0,2 ·
 * 16–21 = 0,3 · 22–27 = 0,4 · 28–33 = 0,5 · 34–39 = 0,6 · 40–45 = 0,7 ·
 * 46–51 = 0,8 · 52–57 = 0,9 · 58–59 = hora seguinte. Em conta: piso de
 * (minutos + 2) ÷ 6. Difere do arredondamento comum em 3, 9, 15, 21… min
 * (15 min = 0,2 h, não 0,3). O banco usa a mesma regra (`decimos_da_tabela`, v52).
 */
export function decimosDaTabela(minutos: number): number {
  return Math.floor((minutos + 2) / 6) / 10;
}

/** Tempo da decolagem ao pouso em décimos de hora pela tabela ("14:28"→"15:57" = 1h29 = 1,5). */
export function tempoDeVoo(decolagem: string | null, pouso: string | null): number | null {
  const m = minutosDeVoo(decolagem, pouso);
  return m === null ? null : decimosDaTabela(m);
}

/**
 * Minutos → "0h15" (o tempo do relógio, sem arredondar). Não usar
 * `horasHm(tempoDeVoo(...))`: o décimo já arredondado vira 0h18 num voo de
 * 15 minutos (08/12/2026, voo de 30/11 SNTF → SN6T).
 */
export function minutosHm(minutos: number | null | undefined): string {
  if (minutos === null || minutos === undefined || !Number.isFinite(minutos)) return "—";
  return `${Math.floor(minutos / 60)}h${String(minutos % 60).padStart(2, "0")}`;
}
