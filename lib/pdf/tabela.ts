import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

/**
 * Copiado do app da AMR Obras (lib/pdf/tabela.ts) em 01/12/2026, com as cores da 73 Aviation.
 *
 * UMA TABELA EM PDF (v359) — o papel de uma listagem, para imprimir ou mandar.
 *
 * Nasceu para a exportação da folha ("modelo de exportação em pdf, excel"),
 * mas não sabe nada de folha: recebe título, colunas e linhas já em texto.
 * A4 deitado, cabeçalho repetido em cada página, linhas zebradas, total em
 * negrito e "página X de Y" no rodapé. Desde o v370 há dois modos de repartir
 * a largura — ver `larguras` em `TabelaDoPdf`.
 *
 * As fontes são as 14 padrão do PDF (Helvetica): não pesam no arquivo e todo
 * leitor tem. Elas só conhecem o alfabeto latino (WinAnsi) — acento e cedilha
 * sim, seta e emoji não —, e a pdf-lib LANÇA ERRO num caractere de fora. Por
 * isso todo texto passa por `latino` antes de ser desenhado.
 */

export type ColunaDoPdf = {
  titulo: string;
  /** Peso relativo: a largura da página é repartida na proporção. */
  peso: number;
  alinhar?: "esquerda" | "direita" | "centro";
};

export type EstiloDaLinha = "GRUPO" | "SUBTOTAL";

export type TabelaDoPdf = {
  titulo: string;
  /** Linhas pequenas debaixo do título: período, filtros, quantas linhas. */
  subtitulos?: string[];
  colunas: ColunaDoPdf[];
  linhas: string[][];
  /**
   * Linhas de agrupamento (73 Aviation, 01/12/2026), uma entrada por linha:
   *   · "GRUPO" — título do grupo (o texto da 1ª célula), numa faixa de
   *     largura inteira; nunca fica sozinho no pé da página;
   *   · "SUBTOTAL" — em negrito com um traço em cima; o rótulo (1ª célula)
   *     ocupa as colunas vazias até o primeiro número.
   * Sem entrada (ou null), a linha é comum.
   */
  estilos?: (EstiloDaLinha | null)[];
  /** Índices das linhas que começam numa página nova (cada grupo na sua página). */
  quebras?: number[];
  /** A última linha, em negrito. Uma célula por coluna (vazia onde não soma). */
  total?: string[];
  /** À esquerda no rodapé de cada página. */
  rodape?: string;
  /**
   * A4 deitado é o padrão; A3 deitado para as tabelas largas demais para o A4 (v369).
   * "auto" (só com `larguras: "conteudo"`) escolhe pela largura medida das colunas.
   */
  folha?: "A4" | "A3" | "auto";
  /**
   * De onde sai a largura de cada coluna (v370).
   *   · "pesos" (o padrão): da proporção dos `peso`, e o texto que não cabe
   *     encolhe e, no limite, é cortado. É como a folha de pagamento é desenhada.
   *   · "conteudo": do que a coluna CARREGA, medido na letra de verdade. Nenhum
   *     título é cortado, coluna curta (data, valor, situação) fica do tamanho
   *     dela, e o texto comprido DESCE para a linha de baixo em vez de ser
   *     cortado — a linha da tabela cresce.
   */
  larguras?: "pesos" | "conteudo";
};

const A4_DEITADO: [number, number] = [841.89, 595.28];
const A3_DEITADO: [number, number] = [1190.55, 841.89];
/**
 * A MARGEM, que a impressora precisa (v386).
 *
 * Arthur, 24/11/2026: "toda página de impressão está ficando sem margem; a
 * impressora não consegue usar 100% da folha". Eram 32 pt (11 mm) de cada lado
 * e o rodapé a 8,5 mm do pé — dentro da faixa em que jato de tinta não imprime
 * (até 12,7 mm embaixo). Agora nada fica a menos de 15 mm da borda: 43 pt no A4.
 *
 * No A3 a margem é maior de propósito: quem não tem impressora A3 imprime
 * "ajustando à folha", o que encolhe tudo para 71% — e os 60 pt viram os mesmos
 * 15 mm no A4.
 */
const MARGEM_A4 = 43;
const MARGEM_A3 = 60;
/** O rodapé (página N de M) fica DENTRO da área da margem para cima, e a tabela para antes dele. */
const ALTURA_DO_RODAPE = 14;
const ALTURA_DA_LINHA = 17;
const CORPO = 8;
/**
 * Texto que não cabe na coluna ENCOLHE antes de ser cortado. No primeiro PDF de
 * adiantamento (19/11/2026) uma chave Pix de 36 caracteres saiu com reticências
 * no fim — e chave cortada num papel de pagamento é pagamento que não sai.
 * Abaixo deste tamanho a letra não se lê impressa; só aí o texto é cortado.
 */
const CORPO_MINIMO = 5.5;
const CARVAO = rgb(0.055, 0.157, 0.275); // marinho #0E2846
const AREIA = rgb(0.953, 0.937, 0.91); // areia #F3EFE8
const ZEBRA = rgb(0.957, 0.949, 0.933);
const CINZA = rgb(0.424, 0.478, 0.549); // marinho-300
const FAIXA_DO_GRUPO = rgb(0.984, 0.894, 0.824); // laranja-100 #FBE4D2

/** Só o que a Helvetica desenha: Latin-1 e a pontuação tipográfica do WinAnsi. O resto vira "?". */
const FORA_DO_LATINO = /[^\u0020-\u007e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac]/g;
export const latino = (texto: unknown) =>
  String(texto ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\u2192/g, ">")
    .replace(FORA_DO_LATINO, "?");

const RETICENCIAS = "\u2026";

/** Corta o texto para caber na largura, com reticências. */
export function caber(texto: string, fonte: PDFFont, tamanho: number, largura: number): string {
  if (fonte.widthOfTextAtSize(texto, tamanho) <= largura) return texto;
  let fim = texto.length;
  while (fim > 1 && fonte.widthOfTextAtSize(`${texto.slice(0, fim)}${RETICENCIAS}`, tamanho) > largura) fim--;
  return `${texto.slice(0, fim).trimEnd()}${RETICENCIAS}`;
}

const FOLGA = 4;
/**
 * Uma célula desce até aqui. Passando, a letra encolhe SE com isso o texto
 * couber inteiro; texto que nem assim cabe é cortado na letra cheia.
 */
const LINHAS_NA_CELULA = 3;
/**
 * Tabela larga demais para a folha diminui a letra de TODAS as células por
 * igual, até aqui, antes de começar a quebrar texto: uma letra só um pouco
 * menor em tudo se lê melhor que metade das células em três linhas.
 */
const CORPO_DA_TABELA_LARGA = 7;
/** Texto até esta largura (uns 16 caracteres) é "coluna curta": data, valor, situação, parcela. Não quebra. */
const COLUNA_CURTA = 72;
/** Nenhuma coluna pede mais que isto por causa de UM texto comprido: ele quebra. */
const TETO_DA_COLUNA = 300;

/**
 * Reparte o texto em linhas que cabem na largura, quebrando nos espaços. Uma
 * palavra maior que a coluna (linha digitável sem espaço, chave Pix) é partida
 * nas letras: no papel de pagamento, número partido em duas linhas se lê;
 * número cortado, não.
 */
export function quebrar(texto: string, fonte: PDFFont, tamanho: number, largura: number): string[] {
  if (fonte.widthOfTextAtSize(texto, tamanho) <= largura) return [texto];
  const linhas: string[] = [];
  let atual = "";
  for (let palavra of texto.split(" ")) {
    if (!palavra) continue;
    const junto = atual ? `${atual} ${palavra}` : palavra;
    if (fonte.widthOfTextAtSize(junto, tamanho) <= largura) {
      atual = junto;
      continue;
    }
    if (atual) linhas.push(atual);
    // O ponto de corte da palavra comprida sai de uma estimativa (regra de três pela largura) e de um ajuste
    // fino de poucas letras. Antes media-se a palavra inteira, depois ela menos uma letra, e assim até caber:
    // uma "palavra" de 3.000 caracteres sem espaço custava 37 segundos de uma célula só.
    for (;;) {
      const inteira = palavra.length > 1 ? fonte.widthOfTextAtSize(palavra, tamanho) : 0;
      if (inteira <= largura) break;
      let fim = Math.max(1, Math.min(palavra.length - 1, Math.floor((palavra.length * largura) / inteira)));
      while (fim > 1 && fonte.widthOfTextAtSize(palavra.slice(0, fim), tamanho) > largura) fim--;
      while (fim < palavra.length - 1 && fonte.widthOfTextAtSize(palavra.slice(0, fim + 1), tamanho) <= largura) fim++;
      linhas.push(palavra.slice(0, fim));
      palavra = palavra.slice(fim);
    }
    atual = palavra;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

type Celula = { linhas: string[]; tamanho: number };

/** O texto de uma célula, já no tamanho de letra e nas linhas em que vai ser desenhado. */
function compor(inteiro: string, fonte: PDFFont, corpo: number, cabe: number, quebra: boolean): Celula {
  if (!inteiro) return { linhas: [], tamanho: corpo };
  if (fonte.widthOfTextAtSize(inteiro, corpo) <= cabe) return { linhas: [inteiro], tamanho: corpo };
  if (!quebra) {
    let tamanho = corpo;
    while (tamanho > CORPO_MINIMO && fonte.widthOfTextAtSize(inteiro, tamanho) > cabe) tamanho -= 0.25;
    return { linhas: [caber(inteiro, fonte, tamanho, cabe)], tamanho };
  }
  // Primeiro descer de linha na letra cheia; só se passar do limite de linhas a letra encolhe.
  // Texto que nem emendado, na menor letra, cabe nas linhas da célula não precisa das tentativas: vai direto
  // ao corte (eram seis quebras do texto inteiro para descobrir o que uma medida já diz).
  const podeCaber = fonte.widthOfTextAtSize(inteiro, CORPO_MINIMO) <= cabe * LINHAS_NA_CELULA;
  for (let tamanho = corpo; podeCaber && tamanho >= CORPO_MINIMO; tamanho -= 0.5) {
    const linhas = quebrar(inteiro, fonte, tamanho, cabe);
    if (linhas.length <= LINHAS_NA_CELULA) return { linhas, tamanho };
  }
  // Nem na menor letra cabe inteiro (observação de 300, 700 caracteres, escrita pela leitura da nota).
  // Encolher não salvaria o texto e deixaria ilegível o que aparece: corta na letra cheia, que se lê.
  // Só o começo do texto interessa para as primeiras linhas: o resto nem é medido.
  const comeco = inteiro.slice(0, Math.max(200, Math.ceil(((cabe * (LINHAS_NA_CELULA + 1)) / (corpo * 0.3)))));
  const linhas = quebrar(comeco, fonte, corpo, cabe).slice(0, LINHAS_NA_CELULA);
  while (linhas.length < LINHAS_NA_CELULA) linhas.push("");
  let ultima = linhas[LINHAS_NA_CELULA - 1];
  while (ultima.length > 1 && fonte.widthOfTextAtSize(`${ultima}${RETICENCIAS}`, corpo) > cabe) ultima = ultima.slice(0, -1);
  linhas[LINHAS_NA_CELULA - 1] = `${ultima.trimEnd()}${RETICENCIAS}`;
  return { linhas, tamanho: corpo };
}

/**
 * A LARGURA DE CADA COLUNA, PELO QUE ELA CARREGA (v370).
 *
 * No primeiro PDF de Contas a pagar (19/11/2026) a largura saía de uma conta em
 * CARACTERES, e a página não comportava a soma: tudo era espremido na mesma
 * proporção. Resultado no papel: "PARCE…" e "ORI…" no cabeçalho e 70 células
 * com reticências, a maioria na observação. Aqui a medida é a da letra de
 * verdade, e cada coluna tem três larguras:
 *
 *   · mínima  — o título inteiro; a coluna curta e a de número, o conteúdo
 *               inteiro (data e dinheiro nunca quebram); a comprida, o bastante
 *               para não virar uma tripa de cinco linhas;
 *   · ideal   — onde nove em cada dez textos cabem numa linha só;
 *   · folgada — onde todos cabem.
 *
 * A página dá a folgada se couber; senão a ideal e o que sobrar; senão a mínima
 * e o que sobrar. O que sobra ENCHE as colunas por igual (`encher`): as médias
 * (empresa, forma, documento) chegam à largura delas primeiro, e quem cede é só
 * a mais larga — a observação —, que é a que aguenta descer de linha. Só quando
 * nem as mínimas cabem (colunas demais) é que tudo encolhe junto.
 *
 * As medidas saem na letra cheia (`CORPO`), sem a folga dos lados.
 */
type Medida = { minima: number; ideal: number; folgada: number };

function medirColunas(t: TabelaDoPdf, normal: PDFFont, negrito: PDFFont): Medida[] {
  return t.colunas.map((c, i) => {
    const titulo = negrito.widthOfTextAtSize(latino(c.titulo), CORPO);
    // O rótulo do total (1ª célula) se espalha pelas colunas vazias ao lado: não alarga a 1ª coluna.
    const doTotal = t.total && i > 0 ? negrito.widthOfTextAtSize(latino(t.total[i] ?? ""), CORPO) : 0;
    const textos: number[] = [];
    let palavra = 0;
    for (const linha of t.linhas) {
      const s = latino(linha[i] ?? "");
      if (!s) continue;
      textos.push(normal.widthOfTextAtSize(s, CORPO));
      // A palavra mais comprida em letras é, com folga, a mais larga: mede-se só ela.
      const maior = s.split(" ").reduce((a, b) => (b.length > a.length ? b : a), "");
      if (maior.length < s.length) palavra = Math.max(palavra, normal.widthOfTextAtSize(maior, CORPO));
      else palavra = Math.max(palavra, textos[textos.length - 1]);
    }
    textos.sort((a, b) => a - b);
    const maiorTexto = textos.length ? textos[textos.length - 1] : 0;
    const noventa = textos.length ? textos[Math.min(textos.length - 1, Math.floor(textos.length * 0.9))] : 0;
    const inteira = c.alinhar === "direita" || maiorTexto <= COLUNA_CURTA;
    const minima = Math.max(titulo, doTotal, inteira ? maiorTexto : Math.max(COLUNA_CURTA, Math.min(palavra, 96)));
    const ideal = Math.max(minima, Math.min(TETO_DA_COLUNA, noventa));
    const folgada = Math.max(ideal, Math.min(TETO_DA_COLUNA, maiorTexto));
    return { minima, ideal, folgada };
  });
}

const somar = (valores: number[]) => valores.reduce((s, v) => s + v, 0);

/** Cada coluna vai de `de` até `ate`, todas subindo juntas até um mesmo nível: a estreita para no teto dela, a larga cede. */
function encher(de: number[], ate: number[], util: number): number[] {
  const com = (nivel: number) => de.map((d, i) => Math.min(ate[i], Math.max(d, nivel)));
  let baixo = 0;
  let alto = Math.max(...ate);
  for (let i = 0; i < 40; i++) {
    const meio = (baixo + alto) / 2;
    if (somar(com(meio)) > util) alto = meio;
    else baixo = meio;
  }
  return com(baixo);
}

/** As larguras em pontos, já com a folga dos lados, para a letra `corpo`. */
function repartir(medidas: Medida[], corpo: number, util: number): number[] {
  const escala = corpo / CORPO;
  const de = (campo: keyof Medida) => medidas.map((m) => m[campo] * escala + 2 * FOLGA);
  const minimas = de("minima");
  const ideais = de("ideal");
  const folgadas = de("folgada");
  if (somar(folgadas) <= util) return folgadas.map((f) => (f * util) / somar(folgadas));
  if (somar(ideais) <= util) return encher(ideais, folgadas, util);
  if (somar(minimas) <= util) return encher(minimas, ideais, util);
  return minimas.map((m) => (m * util) / somar(minimas));
}

export async function tabelaEmPdf(t: TabelaDoPdf): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(latino(t.titulo));
  pdf.setCreator("73 Aviation");
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);

  const peloConteudo = t.larguras === "conteudo";
  const estilos = t.estilos ?? [];
  // O título do grupo ocupa a largura inteira e o rótulo do subtotal se espalha: nenhum dos dois alarga coluna.
  const paraMedir: TabelaDoPdf = {
    ...t,
    linhas: t.linhas.flatMap((l, i) => (estilos[i] === "GRUPO" ? [] : estilos[i] === "SUBTOTAL" ? [["", ...l.slice(1)]] : [l])),
  };
  const medidas = peloConteudo ? medirColunas(paraMedir, normal, negrito) : null;
  // A largura que as colunas pedem, na letra cheia, para nove em cada dez textos caberem numa linha.
  const pedem = medidas ? somar(medidas.map((m) => m.ideal + 2 * FOLGA)) : 0;
  // "auto": A4 enquanto couber nele com um quinto de aperto (que a letra menor e a quebra de linha absorvem).
  const pedida = t.folha === "auto" ? (pedem > (A4_DEITADO[0] - 2 * MARGEM_A4) * 1.2 ? "A3" : "A4") : t.folha;
  const folha = pedida === "A3" ? A3_DEITADO : A4_DEITADO;
  const [largura, altura] = folha;
  const margem = pedida === "A3" ? MARGEM_A3 : MARGEM_A4;
  const util = largura - 2 * margem;
  // A letra: cheia se a tabela cabe; senão diminui na proporção do aperto, até o piso da tabela larga.
  const corpo = medidas && pedem > util ? Math.max(CORPO_DA_TABELA_LARGA, Math.floor(((CORPO * util) / pedem) * 4) / 4) : CORPO;
  /** Distância entre as linhas de texto de uma mesma célula. */
  const entrelinha = corpo + 1.5;
  const pesos = t.colunas.reduce((s, c) => s + c.peso, 0) || 1;
  const larguras = medidas ? repartir(medidas, corpo, util) : t.colunas.map((c) => (util * c.peso) / pesos);
  const inicios = larguras.map((_, i) => margem + larguras.slice(0, i).reduce((s, l) => s + l, 0));

  type Linha = { celulas: Celula[]; altura: number };

  function preparar(textos: string[], fonte: PDFFont, quebra: boolean): Linha {
    const celulas = t.colunas.map((c, i) => compor(latino(textos[i] ?? ""), fonte, corpo, larguras[i] - 2 * FOLGA, quebra && c.alinhar !== "direita"));
    const maisLinhas = Math.max(1, ...celulas.map((c) => c.linhas.length));
    return { celulas, altura: ALTURA_DA_LINHA + (maisLinhas - 1) * entrelinha };
  }

  /** `y` é o pé da linha da tabela; o texto começa do alto dela e desce. */
  function desenhar(pagina: PDFPage, y: number, linha: Linha, fonte: PDFFont, cor = CARVAO) {
    t.colunas.forEach((c, i) => {
      const { linhas, tamanho } = linha.celulas[i];
      linhas.forEach((texto, k) => {
        const w = fonte.widthOfTextAtSize(texto, tamanho);
        const x = c.alinhar === "direita" ? inicios[i] + larguras[i] - FOLGA - w : c.alinhar === "centro" ? inicios[i] + (larguras[i] - w) / 2 : inicios[i] + FOLGA;
        pagina.drawText(texto, { x, y: y + linha.altura - 12 - k * entrelinha, size: tamanho, font: fonte, color: cor });
      });
    });
  }

  const titulos = preparar(t.colunas.map((c) => c.titulo), negrito, false);

  function cabecalhoDaTabela(pagina: PDFPage, y: number) {
    pagina.drawRectangle({ x: margem, y, width: util, height: ALTURA_DA_LINHA, color: CARVAO });
    desenhar(pagina, y, titulos, negrito, AREIA);
  }

  const paginas: PDFPage[] = [];
  let pagina!: PDFPage;
  let y = 0;

  function novaPagina() {
    pagina = pdf.addPage(folha);
    paginas.push(pagina);
    y = altura - margem;
    if (paginas.length === 1) {
      pagina.drawText(caber(latino(t.titulo), negrito, 15, util), { x: margem, y: y - 15, size: 15, font: negrito, color: CARVAO });
      y -= 24;
      for (const s of t.subtitulos ?? []) {
        pagina.drawText(caber(latino(s), normal, 9, util), { x: margem, y: y - 9, size: 9, font: normal, color: CINZA });
        y -= 13;
      }
      y -= 6;
    } else {
      pagina.drawText(caber(latino(`${t.titulo} (continuação)`), negrito, 10, util), { x: margem, y: y - 10, size: 10, font: negrito, color: CARVAO });
      y -= 18;
    }
    y -= ALTURA_DA_LINHA;
    cabecalhoDaTabela(pagina, y);
  }

  novaPagina();
  const chao = margem + ALTURA_DO_RODAPE + 6;
  let zebra = 0;
  const quebras = new Set(t.quebras ?? []);
  /** A linha que vem depois de um subtotal ou do total não fica para a página seguinte sozinha. */
  const reservar = (n: number) => (estilos[n + 1] === "SUBTOTAL" || (n === t.linhas.length - 1 && t.total) ? ALTURA_DA_LINHA : 0);
  t.linhas.forEach((textos, n) => {
    const estilo = estilos[n] ?? null;
    const paginaNova = n > 0 && quebras.has(n);
    if (paginaNova) novaPagina();
    if (estilo === "GRUPO") {
      const alto = ALTURA_DA_LINHA + 3;
      // O título leva junto ao menos uma linha: no pé da página ele passa para a próxima.
      if (y - 6 - alto - ALTURA_DA_LINHA < chao) novaPagina();
      else if (n > 0 && !paginaNova) y -= 6;
      y -= alto;
      pagina.drawRectangle({ x: margem, y, width: util, height: alto, color: FAIXA_DO_GRUPO });
      const titulo = latino(textos.find((s) => s) ?? "");
      pagina.drawText(caber(titulo, negrito, corpo + 1.5, util - 2 * FOLGA), { x: margem + FOLGA, y: y + 6, size: corpo + 1.5, font: negrito, color: CARVAO });
      zebra = 0;
      return;
    }
    if (estilo === "SUBTOTAL") {
      const linha = preparar(["", ...textos.slice(1)], negrito, false);
      if (y - linha.altura - reservar(n) < chao) novaPagina();
      y -= linha.altura;
      pagina.drawLine({ start: { x: margem, y: y + linha.altura }, end: { x: margem + util, y: y + linha.altura }, thickness: 0.5, color: CINZA });
      desenhar(pagina, y, linha, negrito);
      // O rótulo vai da margem até a primeira coluna com valor.
      const ate = textos.findIndex((s, i) => i > 0 && Boolean(s));
      const espaco = (ate > 0 ? inicios[ate] : margem + util) - margem - 2 * FOLGA;
      pagina.drawText(caber(latino(textos[0] ?? ""), negrito, corpo, espaco), { x: margem + FOLGA, y: y + linha.altura - 12, size: corpo, font: negrito, color: CARVAO });
      zebra = 0;
      return;
    }
    const linha = preparar(textos, normal, peloConteudo);
    if (y - linha.altura - reservar(n) < chao) novaPagina();
    y -= linha.altura;
    if (zebra % 2 === 1) pagina.drawRectangle({ x: margem, y, width: util, height: linha.altura, color: ZEBRA });
    zebra += 1;
    desenhar(pagina, y, linha, normal);
  });

  if (!t.linhas.length) {
    y -= ALTURA_DA_LINHA;
    pagina.drawText("Nenhuma linha com os filtros escolhidos.", { x: margem + FOLGA, y: y + 5, size: corpo, font: normal, color: CINZA });
  }

  if (t.total && t.linhas.length) {
    // O total não fica sozinho no alto de uma página nova sem o cabeçalho: novaPagina já o desenha.
    if (y - ALTURA_DA_LINHA < chao) novaPagina();
    y -= ALTURA_DA_LINHA;
    pagina.drawLine({ start: { x: margem, y: y + ALTURA_DA_LINHA }, end: { x: margem + util, y: y + ALTURA_DA_LINHA }, thickness: 0.8, color: CARVAO });
    desenhar(pagina, y, preparar(["", ...t.total.slice(1)], negrito, false), negrito);
    const ate = t.total.findIndex((s, i) => i > 0 && Boolean(s));
    const espaco = (ate > 0 ? inicios[ate] : margem + util) - margem - 2 * FOLGA;
    pagina.drawText(caber(latino(t.total[0] ?? ""), negrito, corpo, espaco), { x: margem + FOLGA, y: y + ALTURA_DA_LINHA - 12, size: corpo, font: negrito, color: CARVAO });
  }

  paginas.forEach((p, i) => {
    const numero = `Página ${i + 1} de ${paginas.length}`;
    p.drawText(numero, { x: largura - margem - normal.widthOfTextAtSize(numero, 7.5), y: margem, size: 7.5, font: normal, color: CINZA });
    if (t.rodape) p.drawText(caber(latino(t.rodape), normal, 7.5, util - 90), { x: margem, y: margem, size: 7.5, font: normal, color: CINZA });
  });

  return pdf.save();
}

/** Cabeçalhos HTTP de download de PDF. */
export function cabecalhosPdf(nome: string): Record<string, string> {
  return {
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(nome)}`,
    "Cache-Control": "no-store",
  };
}
