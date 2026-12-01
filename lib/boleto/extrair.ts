import "server-only";

import sharp from "sharp";
import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, ITFReader, RGBLuminanceSource } from "@zxing/library";

import { linhaDoCodigoDeBarras, procurarLinhaNoTexto, type LinhaLida } from "./linha";

/**
 * A linha digitável EXATA, sem IA, quando dá:
 *
 *  - PDF: o boleto gerado pelo banco traz a linha como texto. Ler o texto é
 *    copiar — não há dígito "deslizado" como na leitura do desenho (a fatura
 *    da Infraero de 10/2026 entrou com um 0 a mais no 3º campo e o DV geral
 *    trocado).
 *  - Foto: as barras do código (Intercalado 2 de 5, 44 dígitos) são lidas
 *    pelo ZXing, em algumas rotações e tamanhos.
 *
 * Só devolve código que confere em todos os dígitos verificadores. Acessória
 * (CLAUDE.md §9): qualquer falha devolve nulo e a leitura da IA segue.
 */

export type LinhaExata = LinhaLida & { fonte: "PDF" | "BARRAS" };

async function linhaDoPdf(bytes: Buffer): Promise<LinhaLida | null> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  return procurarLinhaNoTexto(text);
}

const LEITOR = (() => {
  const dicas = new Map<DecodeHintType, unknown>();
  dicas.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.ITF]);
  dicas.set(DecodeHintType.ALLOWED_LENGTHS, Int32Array.from([44]));
  dicas.set(DecodeHintType.TRY_HARDER, true);
  return { leitor: new ITFReader(), dicas };
})();

async function linhaDasBarras(bytes: Buffer): Promise<LinhaLida | null> {
  // Desvira a foto pelo EXIF numa etapa própria: o sharp faz um giro só por
  // processamento, e o giro de cada tentativa apagaria o do EXIF.
  const base = sharp(await sharp(bytes, { failOn: "none" }).rotate().toBuffer());
  for (const giro of [0, 90, 270, 180]) {
    for (const largura of [2400, 1600, 3200]) {
      try {
        const { data, info } = await base
          .clone()
          .rotate(giro)
          .resize({ width: largura, withoutEnlargement: false })
          .greyscale()
          .raw()
          .toBuffer({ resolveWithObject: true });
        // RGBLuminanceSource aceita luminância de 1 canal num Uint8ClampedArray.
        const fonte = new RGBLuminanceSource(new Uint8ClampedArray(data), info.width, info.height);
        const resultado = LEITOR.leitor.decode(new BinaryBitmap(new HybridBinarizer(fonte)), LEITOR.dicas);
        const lida = linhaDoCodigoDeBarras(resultado.getText());
        if (lida) return lida;
      } catch {
        /* não achou nesta rotação/tamanho: tenta o próximo */
      }
    }
  }
  return null;
}

export async function linhaExata(bytes: Buffer, tipo: string): Promise<LinhaExata | null> {
  try {
    if (tipo === "application/pdf") {
      const lida = await linhaDoPdf(bytes);
      return lida ? { ...lida, fonte: "PDF" } : null;
    }
    const lida = await linhaDasBarras(bytes);
    return lida ? { ...lida, fonte: "BARRAS" } : null;
  } catch {
    return null;
  }
}
