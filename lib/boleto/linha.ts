/**
 * Linha digitável do boleto: confere os dígitos e tira dela o vencimento e
 * o valor. É a parte mais confiável do documento — quando os dígitos
 * verificadores fecham, o que está codificado ali vale mais do que a
 * leitura do desenho do boleto.
 *
 * Boleto de cobrança bancária (47 dígitos):
 *   campo 1 (10) · campo 2 (11) · campo 3 (11) · DV geral (1) ·
 *   fator de vencimento (4) + valor em centavos (10)
 * Cada campo tem o seu dígito (módulo 10) e o DV geral (módulo 11) confere
 * o código de barras inteiro — um dígito trocado ou "deslizado" em
 * qualquer lugar derruba a conferência.
 *
 * Conta de consumo (48 dígitos, começa com 8: água, luz, tributo): quatro
 * blocos de 11 + dígito; sem fator de vencimento — devolvemos só o valor.
 *
 * Sem `server-only`: a tela usa para conferir o que a pessoa digita.
 */

export type LinhaLida = {
  digitos: string;
  tipo: "COBRANCA" | "CONCESSIONARIA";
  /** Todos os dígitos verificadores fecham (dos campos e o geral). */
  valida: boolean;
  vencimento: string | null;
  valor: number | null;
};

/** Módulo 10 (peso 2,1,2,1… da direita). */
function modulo10(bloco: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = bloco.length - 1; i >= 0; i--) {
    let n = Number(bloco[i]) * peso;
    if (n > 9) n -= 9;
    soma += n;
    peso = peso === 2 ? 1 : 2;
  }
  const resto = soma % 10;
  return resto === 0 ? 0 : 10 - resto;
}

/** Soma do módulo 11 (pesos 2 a 9 da direita, recomeçando). */
function soma11(bloco: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = bloco.length - 1; i >= 0; i--) {
    soma += Number(bloco[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  return soma;
}

/** DV geral do código de barras de cobrança: 0, 10 e 11 viram 1. */
function dvGeralCobranca(barrasSemDv: string): number {
  const dv = 11 - (soma11(barrasSemDv) % 11);
  return dv === 0 || dv > 9 ? 1 : dv;
}

/** DV de bloco da conta de consumo em módulo 11: resto 0 ou 1 vira 0. */
function modulo11Consumo(bloco: string): number {
  const resto = soma11(bloco) % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/** Conta de consumo: o 3º dígito diz se os DVs são em módulo 10 (6, 7) ou 11 (8, 9). */
function dvConsumo(bloco: string, identificador: string): number {
  return identificador === "8" || identificador === "9" ? modulo11Consumo(bloco) : modulo10(bloco);
}

/** 03/07/2000 = fator 1000; em 22/02/2025 o contador voltou a 1000. */
function dataDoFator(fator: number): string | null {
  if (!Number.isInteger(fator) || fator < 1000 || fator > 9999) return null;
  const candidatos = [Date.UTC(2000, 6, 3), Date.UTC(2025, 1, 22)].map((base) => new Date(base + (fator - 1000) * 86_400_000));
  const hoje = Date.now();
  // Vale a data que faz sentido para uma conta de hoje: do ano passado até 5 anos à frente.
  const plausivel = candidatos.filter((d) => d.getTime() > hoje - 400 * 86_400_000 && d.getTime() < hoje + 1800 * 86_400_000);
  const escolhida = plausivel[0] ?? candidatos[candidatos.length - 1];
  return escolhida.toISOString().slice(0, 10);
}

/** Código de barras (44) a partir da linha de cobrança (47). */
function barrasDaCobranca(l: string): string {
  return l.slice(0, 4) + l[32] + l.slice(33, 47) + l.slice(4, 9) + l.slice(10, 20) + l.slice(21, 31);
}

export function lerLinhaDigitavel(texto: string | null | undefined): LinhaLida | null {
  const digitos = String(texto ?? "").replace(/\D/g, "");
  if (digitos.length !== 47 && digitos.length !== 48) return null;

  if (digitos.length === 48) {
    const blocos = [0, 1, 2, 3].map((i) => digitos.slice(i * 12, i * 12 + 12));
    const barras = blocos.map((b) => b.slice(0, 11)).join("");
    const identificador = digitos[2];
    const valida =
      digitos.startsWith("8") &&
      blocos.every((b) => dvConsumo(b.slice(0, 11), identificador) === Number(b[11])) &&
      dvConsumo(barras.slice(0, 3) + barras.slice(4), identificador) === Number(barras[3]);
    // Valor: posições 5 a 15 do código de barras (11 dígitos, centavos), quando o 3º dígito é 6 ou 8 (valor real).
    const centavos = identificador === "6" || identificador === "8" ? Number(barras.slice(4, 15)) : 0;
    return { digitos, tipo: "CONCESSIONARIA", valida, vencimento: null, valor: centavos > 0 ? centavos / 100 : null };
  }

  const campos = [
    { bloco: digitos.slice(0, 9), dv: Number(digitos[9]) },
    { bloco: digitos.slice(10, 20), dv: Number(digitos[20]) },
    { bloco: digitos.slice(21, 31), dv: Number(digitos[31]) },
  ];
  const barras = barrasDaCobranca(digitos);
  const valida = campos.every((c) => modulo10(c.bloco) === c.dv) && dvGeralCobranca(barras.slice(0, 4) + barras.slice(5)) === Number(barras[4]);

  const fator = Number(digitos.slice(33, 37));
  const centavos = Number(digitos.slice(37, 47));
  return {
    digitos,
    tipo: "COBRANCA",
    valida,
    vencimento: dataDoFator(fator),
    valor: centavos > 0 ? centavos / 100 : null,
  };
}

/**
 * Linha digitável a partir do código de barras (44 dígitos), que é o que o
 * leitor das barras devolve. Nula quando o código não confere.
 */
export function linhaDoCodigoDeBarras(codigo: string): LinhaLida | null {
  const b = codigo.replace(/\D/g, "");
  if (b.length !== 44) return null;
  let linha: string;
  if (b.startsWith("8")) {
    const id = b[2];
    linha = [0, 1, 2, 3].map((i) => {
      const bloco = b.slice(i * 11, i * 11 + 11);
      return bloco + dvConsumo(bloco, id);
    }).join("");
  } else {
    const c1 = b.slice(0, 4) + b.slice(19, 24);
    const c2 = b.slice(24, 34);
    const c3 = b.slice(34, 44);
    linha = c1 + modulo10(c1) + c2 + modulo10(c2) + c3 + modulo10(c3) + b[4] + b.slice(5, 19);
  }
  const lida = lerLinhaDigitavel(linha);
  return lida?.valida ? lida : null;
}

/**
 * Procura a linha digitável num texto (o texto de um PDF). Aceita os grupos
 * como vêm impressos ("23793.12909 60000.550321 …") e a sequência corrida;
 * devolve a primeira que confere.
 */
export function procurarLinhaNoTexto(texto: string): LinhaLida | null {
  const padroes = [
    // Cobrança: 5.5 5.6 5.6 1 14
    /\d{5}[.\s]?\d{5}\s*\d{5}[.\s]?\d{6}\s*\d{5}[.\s]?\d{6}\s*\d\s*\d{14}/g,
    // Conta de consumo: 4 blocos de 11 + DV, com ou sem hífen
    /8\d{10}[-\s]?\d\s*\d{11}[-\s]?\d\s*\d{11}[-\s]?\d\s*\d{11}[-\s]?\d/g,
    // Corrida, sem separador
    /(?<!\d)\d{47,48}(?!\d)/g,
  ];
  for (const padrao of padroes) {
    for (const achado of texto.matchAll(padrao)) {
      const lida = lerLinhaDigitavel(achado[0]);
      if (lida?.valida) return lida;
    }
  }
  // Só o código de barras corrido (44 dígitos), em alguns PDFs gerados.
  for (const achado of texto.matchAll(/(?<!\d)\d{44}(?!\d)/g)) {
    const lida = linhaDoCodigoDeBarras(achado[0]);
    if (lida) return lida;
  }
  return null;
}

/**
 * A linha digitável em grupos, do jeito que vem impressa no boleto. Fica
 * aqui (e não no BotaoCopiar, que é de tela) para a ficha da conta, que
 * roda no servidor, poder chamar.
 */
export function linhaFormatada(digitos: string): string {
  const d = digitos.replace(/\D/g, "");
  if (d.length !== 47) return d;
  return `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ${d.slice(21, 26)}.${d.slice(26, 32)} ${d[32]} ${d.slice(33)}`;
}
