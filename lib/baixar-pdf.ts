/**
 * Copiado do app da AMR Obras (lib/baixar-pdf.ts) em 01/12/2026.
 *
 * BAIXAR UM PDF SEM SAIR DA TELA (v374, separado no v376).
 *
 * O PDF é buscado pelo código, e não por um link. Com o link, quando a rota
 * recusava — a lista de Lançamentos sem filtro tem mais de nove mil linhas —,
 * o navegador saía do app e mostrava a frase da recusa sozinha numa página em
 * branco. Assim a resposta volta para quem chamou: se é o arquivo, baixa; se é
 * aviso, a janela o mostra, com a saída ao lado.
 *
 * Roda só no navegador (usa `document`).
 */
export type RespostaDoPdf = { ok: true } | { ok: false; texto: string; podeInsistir: boolean };

/** `insistir` é o "gerar assim mesmo" depois do aviso de que são páginas demais (lib/dados/responder-planilha.ts). */
export async function baixarPdf(endereco: string, insistir = false): Promise<RespostaDoPdf> {
  try {
    const r = await fetch(`${endereco}${insistir ? `${endereco.includes("?") ? "&" : "?"}grande=1` : ""}`, { cache: "no-store" });
    if (!r.ok) {
      const texto = (await r.text()).slice(0, 300) || "Não deu para gerar o PDF.";
      return { ok: false, texto, podeInsistir: r.status === 413 && r.headers.get("x-pode-insistir") === "1" };
    }
    // Sessão vencida: o servidor redireciona para a tela de entrar, e o `fetch` a segue e recebe 200 com HTML.
    // Sem esta conferência, a tela de login era baixada com nome de PDF e a janela fechava como sucesso.
    if (!(r.headers.get("content-type") ?? "").includes("application/pdf")) {
      return {
        ok: false,
        texto: r.redirected || r.url.includes("/login") ? "Sua sessão expirou. Entre de novo (em outra aba, para não perder esta tela) e peça o PDF outra vez." : "O servidor não devolveu um PDF. Tente de novo.",
        podeInsistir: false,
      };
    }
    const nome = decodeURIComponent(/filename\*=UTF-8''([^;]+)/i.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? "exportacao.pdf");
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return { ok: true };
  } catch {
    return { ok: false, texto: "Não deu para gerar o PDF: a conexão caiu no meio. Tente de novo.", podeInsistir: false };
  }
}
