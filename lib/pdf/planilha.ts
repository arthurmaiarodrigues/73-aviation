import type ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";

import { tabelaEmPdf, type ColunaDoPdf, type EstiloDaLinha } from "./tabela";

/**
 * Copiado do app da AMR Obras (lib/pdf/planilha.ts) em 01/12/2026.
 *
 * A PLANILHA QUE JÁ EXISTE, EM PDF (v369).
 *
 * Arthur, 19/11/2026: "todo botão exportar, ter opção de exportar direto em
 * pdf também". São catorze listagens, cada uma com as suas colunas, montadas
 * em ExcelJS. Escrever um segundo desenho para cada uma seria ter dois lugares
 * para lembrar de mexer a cada coluna nova — e o PDF e o Excel acabariam
 * dizendo coisas diferentes.
 *
 * Aqui o PDF sai DA PRÓPRIA PLANILHA: a rota monta o Excel como sempre e, se o
 * pedido veio com `formato=pdf`, este módulo lê as abas e desenha as mesmas
 * colunas, linhas e totais. O que muda de um formato para o outro é só o papel.
 *
 *   · a linha 1 em negrito é o cabeçalho (é como `formatarCabecalho` deixa);
 *   · a última linha em negrito é o total (`adicionarTotal`);
 *   · dinheiro, data e porcentagem saem como a planilha os mostra (pelo
 *     formato da célula), não como o número cru;
 *   · coluna sem nenhum valor some, para sobrar largura para as outras;
 *   · cada aba vira uma seção, com o nome dela no título;
 *   · a largura de cada coluna sai do que ela carrega, e o texto comprido desce
 *     de linha em vez de ser cortado (v370 — lib/pdf/tabela.ts);
 *   · tabela larga demais para o A4 deitado sai em A3 deitado.
 *
 * Planilha que não é tabela — o espelho de ponto, o relatório fotográfico, o
 * diário de obra, feitos em cima de um arquivo-modelo — não passa por aqui.
 */

/** Acima disto o PDF só sai a pedido expresso de quem exporta ("gerar assim mesmo"). */
const MAXIMO_DE_LINHAS = 6000;
/** E acima disto nem a pedido: o arquivo não abriria em lugar nenhum. */
const TETO_DE_LINHAS = 40000;

/**
 * Passou do que cabe num PDF que alguém vá abrir. A rota devolve o aviso, e a
 * janela de exportar o mostra com a saída: filtrar, ir de Excel ou — enquanto
 * `podeInsistir` — gerar assim mesmo (v374; antes era uma recusa seca, numa
 * página em branco).
 */
export class PlanilhaGrandeDemais extends Error {
  linhas: number;
  paginas: number;
  podeInsistir: boolean;
  constructor(linhas: number) {
    const paginas = Math.ceil(linhas / 28);
    const podeInsistir = linhas <= TETO_DE_LINHAS;
    const milhar = linhas.toLocaleString("pt-BR");
    super(
      podeInsistir
        ? `São ${milhar} linhas: em PDF passaria de ${paginas} páginas. Filtre a lista ou exporte em Excel.`
        : `São ${milhar} linhas: é demais para um PDF. Filtre a lista ou exporte em Excel.`,
    );
    this.linhas = linhas;
    this.paginas = paginas;
    this.podeInsistir = podeInsistir;
  }
}

const dois = (n: number) => String(n).padStart(2, "0");
const MOEDA = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** O valor da célula como a planilha o mostra, e se é número (para alinhar à direita). */
function lerCelula(celula: ExcelJS.Cell): { texto: string; numero: boolean } {
  let v: unknown = celula.value;
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[]; error?: unknown };
    if (o.richText) v = o.richText.map((p) => p.text).join("");
    else if ("result" in o) v = o.result;
    else if ("text" in o) v = o.text;
    // Erro de fórmula, fórmula sem resultado guardado, ou outro objeto: célula vazia, nunca "[object Object]".
    else v = "";
  }
  if (v === null || v === undefined || v === "") return { texto: "", numero: false };
  const formato = String(celula.numFmt ?? "");

  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return { texto: "", numero: false };
    // Só data, foi gravada ao meio-dia UTC: lê em UTC. Com hora, idem — ver abaixo.
    if (/h/i.test(formato)) {
      // A célula já traz a hora de parede da Bahia (`instanteParaPlanilha`): lida em UTC, sem converter de novo.
      return { texto: v.toLocaleString("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }), numero: false };
    }
    return { texto: `${dois(v.getUTCDate())}/${dois(v.getUTCMonth() + 1)}/${v.getUTCFullYear()}`, numero: false };
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { texto: "", numero: true };
    if (/R\$/.test(formato)) return { texto: MOEDA.format(v), numero: true };
    if (/%/.test(formato)) return { texto: `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`, numero: true };
    // Inteiro sem formato pode ser ano, número de nota ou quantidade: sem ponto de milhar, que estragaria "2026".
    if (Number.isInteger(v) && !/[#0][.,][#0]/.test(formato)) return { texto: String(v), numero: true };
    // As casas são as do formato da célula, como o Excel mostra: "#,##0.000" dá três, sempre. Antes a mesma
    // coluna de quantidade saía "10,00" numa linha e "1,234" na outra.
    const casas = /\.(0+)/.exec(formato)?.[1].length;
    return { texto: v.toLocaleString("pt-BR", casas === undefined ? { maximumFractionDigits: 3 } : { minimumFractionDigits: casas, maximumFractionDigits: casas }), numero: true };
  }
  if (typeof v === "boolean") return { texto: v ? "SIM" : "NÃO", numero: false };
  return { texto: String(v), numero: false };
}

const emNegrito = (linha: ExcelJS.Row) => linha.font?.bold === true || linha.getCell(1).font?.bold === true;

type Secao = { nome: string; colunas: ColunaDoPdf[]; linhas: string[][]; total?: string[]; estilos: (EstiloDaLinha | null)[]; quebras: number[] };

function lerAba(ws: ExcelJS.Worksheet, limite: number): Secao | null {
  const nColunas = ws.columnCount;
  const nLinhas = ws.rowCount;
  if (!nColunas || !nLinhas) return null;

  const todas: { texto: string; numero: boolean }[][] = [];
  for (let r = 1; r <= nLinhas; r++) {
    const linha = ws.getRow(r);
    todas.push(Array.from({ length: nColunas }, (_, c) => lerCelula(linha.getCell(c + 1))));
  }

  const temCabecalho = emNegrito(ws.getRow(1));
  const corpo = todas.slice(temCabecalho ? 1 : 0);
  // A linha de total: a última, em negrito. Linha em branco no fim (não deveria haver) não conta.
  while (corpo.length && corpo[corpo.length - 1].every((c) => !c.texto)) corpo.pop();
  const ultima = corpo.length ? ws.getRow((temCabecalho ? 1 : 0) + corpo.length) : null;
  // Vale também quando a de total é a ÚNICA linha (filtro que não trouxe nada): senão o PDF dizia "1 linha"
  // e mostrava "TOTAL R$ 0,00" como se fosse um dado, em vez de "Nenhuma linha com os filtros escolhidos".
  const total = corpo.length >= 1 && ultima && emNegrito(ultima) ? corpo.pop() : undefined;
  if (corpo.length > limite) throw new PlanilhaGrandeDemais(corpo.length);

  // Só as colunas que dizem alguma coisa NAS LINHAS. A que só tem total é a soma de nada: nas contas
  // abertas, "VALOR PAGO" saía vazia de cima a baixo com um "R$ 0,00" no pé, tomando largura das outras.
  const usadas = Array.from({ length: nColunas }, (_, c) => c).filter((c) => (corpo.length ? corpo.some((l) => l[c].texto) : Boolean(total?.[c].texto)));
  if (!usadas.length) return null;

  // A largura não sai daqui: o desenho mede cada coluna na letra de verdade (`larguras: "conteudo"`).
  const colunas: ColunaDoPdf[] = usadas.map((c) => {
    const preenchidas = corpo.filter((l) => l[c].texto);
    const numerica = preenchidas.length > 0 && preenchidas.filter((l) => l[c].numero).length > preenchidas.length / 2;
    return { titulo: temCabecalho ? todas[0][c].texto : "", peso: 1, alinhar: numerica ? "direita" : "esquerda" };
  });

  // Linha em negrito no meio (73 Aviation): só a 1ª célula = título de grupo; com números = subtotal.
  const primeira = temCabecalho ? 2 : 1;
  const estilos = corpo.map((l, r): EstiloDaLinha | null => {
    if (!emNegrito(ws.getRow(primeira + r))) return null;
    return l.slice(1).some((c) => c.texto) ? "SUBTOTAL" : "GRUPO";
  });

  // Quebra de página da planilha (row.addPageBreak): a linha SEGUINTE à marcada começa página nova no PDF.
  const marcadas = (ws as unknown as { rowBreaks?: { id: number }[] }).rowBreaks ?? [];
  const quebras = marcadas.map((q) => q.id + 1 - primeira).filter((i) => i > 0 && i < corpo.length);

  return {
    nome: ws.name,
    estilos,
    quebras,
    colunas,
    linhas: corpo.map((l) => usadas.map((c) => l[c].texto)),
    total: total ? usadas.map((c) => total[c].texto) : undefined,
  };
}

export async function planilhaEmPdf(wb: ExcelJS.Workbook, titulo: string, rodape: string, opcoes: { grande?: boolean; subtitulos?: string[] } = {}): Promise<Uint8Array> {
  const limite = opcoes.grande ? TETO_DE_LINHAS : MAXIMO_DE_LINHAS;
  const secoes = wb.worksheets.map((ws) => lerAba(ws, limite)).filter((s): s is Secao => s !== null);
  if (!secoes.length) {
    return tabelaEmPdf({ titulo, colunas: [{ titulo: "", peso: 1 }], linhas: [], rodape });
  }

  const partes: Uint8Array[] = [];
  for (const s of secoes) {
    partes.push(
      await tabelaEmPdf({
        titulo: secoes.length > 1 ? `${titulo} — ${s.nome}` : titulo,
        subtitulos: [...(opcoes.subtitulos ?? []), ...(s.estilos.some(Boolean) ? [] : [`${s.linhas.length} ${s.linhas.length === 1 ? "linha" : "linhas"}`])],
        colunas: s.colunas,
        linhas: s.linhas,
        total: s.total,
        estilos: s.estilos,
        quebras: s.quebras,
        rodape,
        larguras: "conteudo",
        folha: "auto",
      }),
    );
  }
  if (partes.length === 1) return partes[0];

  // Uma aba atrás da outra, num arquivo só.
  const junto = await PDFDocument.create();
  junto.setTitle(titulo);
  junto.setCreator("73 Aviation");
  for (const parte of partes) {
    const origem = await PDFDocument.load(parte);
    for (const pagina of await junto.copyPages(origem, origem.getPageIndices())) junto.addPage(pagina);
  }
  return junto.save();
}
