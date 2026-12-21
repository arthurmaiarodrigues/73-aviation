import "server-only";

import { criarClienteAdmin } from "@/lib/supabase/admin";
import { data as fmtData } from "@/lib/formato";

/**
 * Aviso pelo WhatsApp, pela API oficial (Cloud API da Meta).
 *
 * A Meta só deixa mandar MODELO aprovado para quem não escreveu primeiro.
 * Um modelo genérico ("título" + "texto" em lacunas) ela classifica como
 * marketing e recusa como utilidade, então cada tipo de aviso tem o seu
 * modelo, com o texto fixo escrito no painel da Meta e só os dados nas
 * lacunas. Todos em pt_BR, categoria UTILIDADE, validade de 12 horas e
 * botão de link FIXO (sem lacuna) — por isso a chamada só manda o corpo.
 *
 * Os textos (para conferir/recriar no painel da Meta) estão em MODELOS.
 *
 * Sem WHATSAPP_TOKEN e WHATSAPP_PHONE_ID nada é enviado e nada falha —
 * o aviso é acessório, como o push: a ação que o disparou não pode cair
 * por causa dele.
 */

const VERSAO = process.env.WHATSAPP_API_VERSAO?.trim() || "v23.0";
const IDIOMA = process.env.WHATSAPP_IDIOMA?.trim() || "pt_BR";

/** Nome do modelo na Meta, quantas lacunas e (só documentação) o texto e o botão. */
export const MODELOS = {
  reserva: {
    nome: "ppznm_reserva",
    lacunas: 3,
    texto: "Agenda da aeronave PP-ZNM: a reserva de {{1}} para {{2}} foi {{3}}. / Os detalhes estão na agenda do app da sociedade.",
    botao: "Abrir a agenda → /agenda",
  },
  pedido_reserva: {
    nome: "ppznm_pedido_reserva",
    lacunas: 2,
    texto: "Pedido de reserva da aeronave PP-ZNM: {{1}} quer o avião para {{2}}. / Abra a agenda do app da sociedade e responda se concorda ou se precisa do avião nesse período.",
    botao: "Abrir a agenda → /agenda",
  },
  reserva_sem_voo: {
    nome: "ppznm_reserva_sem_voo",
    lacunas: 2,
    texto: "A reserva da aeronave PP-ZNM de {{1}} para {{2}} terminou sem voo lançado no diário de bordo. / Se houve voo, lance no app da sociedade. Se não houve, marque a reserva como não realizada.",
    botao: "Abrir o app → /inicio",
  },
  reembolso: {
    nome: "ppznm_reembolso",
    lacunas: 2,
    texto: "Reembolso ao piloto da aeronave PP-ZNM: {{1}}, no valor de {{2}}. / Veja a sua parte e marque o pagamento na tela de reembolsos do app da sociedade.",
    botao: "Abrir os reembolsos → /reembolsos",
  },
  reembolso_pago: {
    nome: "ppznm_reembolso_pago",
    lacunas: 2,
    texto: "Pagamento de reembolso da aeronave PP-ZNM: {{1}} marcou como paga a parte dele. Comprovante: {{2}}. / Confira na tela de reembolsos do app da sociedade.",
    botao: "Abrir os reembolsos → /reembolsos",
  },
  anotacao_urgente: {
    nome: "ppznm_anotacao_urgente",
    lacunas: 2,
    texto: "Problema URGENTE anotado na aeronave PP-ZNM por {{1}}: {{2}} / Confira as anotações no app da sociedade antes do próximo voo.",
    botao: "Abrir as anotações → /anotacoes",
  },
  piloto_indisponivel: {
    nome: "ppznm_piloto_indisponivel",
    lacunas: 3,
    texto: "Agenda da aeronave PP-ZNM: o piloto {{1}} não estará disponível de {{2}} a {{3}}. / Confira a agenda no app da sociedade antes de marcar voos nesse período.",
    botao: "Abrir a agenda → /agenda",
  },
  voo_recusado: {
    nome: "ppznm_voo_recusado",
    lacunas: 3,
    texto: "O app recusou o lançamento do voo da aeronave PP-ZNM de {{1}}, feito por {{2}}. Motivo: {{3}} / Confira com o piloto e lance o voo de novo no app da sociedade.",
    botao: "Abrir os voos → /voos",
  },
  despesa: {
    nome: "ppznm_despesa",
    lacunas: 4,
    texto: "Nova despesa da aeronave PP-ZNM lançada por {{1}}: {{2}}, no valor total de {{3}}. A sua parte é de {{4}}. / Confira a despesa e o comprovante no app da sociedade.",
    botao: "Abrir as despesas → /despesas",
  },
  teste: {
    nome: "ppznm_teste",
    lacunas: 1,
    texto: "Teste dos avisos da aeronave PP-ZNM para {{1}}: se esta mensagem chegou, o WhatsApp do app da sociedade está funcionando.",
    botao: "Abrir o app → /inicio",
  },
} as const;

export type ModeloWhatsapp = keyof typeof MODELOS;

/** O que vai pelo WhatsApp: qual modelo e o conteúdo de cada lacuna, na ordem. */
export type AvisoWhatsapp = { modelo: ModeloWhatsapp; lacunas: string[] };

/** Período de reserva como entra na lacuna: "20/12/2026 a 21/12/2026 com destino SBSV". */
export function periodoWhats(inicio: string, fim: string | null | undefined, destino?: string | null): string {
  const ate = fim && fim !== inicio ? ` a ${fmtData(fim)}` : "";
  return `${fmtData(inicio)}${ate}${destino ? ` com destino ${destino.toUpperCase()}` : ""}`;
}

export function whatsappConfigurado(): boolean {
  return Boolean(process.env.WHATSAPP_TOKEN?.trim() && process.env.WHATSAPP_PHONE_ID?.trim());
}

/**
 * Lacuna de modelo não aceita vazio, quebra de linha nem tabulação, e tem
 * limite de tamanho. Deixa tudo numa linha e corta o excesso.
 */
function lacuna(texto: string, limite = 400): string {
  const limpo = texto.replace(/\s+/g, " ").trim();
  if (!limpo) return "—";
  return limpo.length > limite ? `${limpo.slice(0, limite - 1)}…` : limpo;
}

type Destino = { usuario_id: string; nome: string | null; telefone: string };

/**
 * Número como o WhatsApp conhece. No Brasil, o celular de DDD 31 para cima
 * (fora de SP, RJ e ES) fica registrado no WhatsApp SEM o nono dígito: a Meta
 * aceita o envio para "55 73 9XXXX-XXXX", mas a mensagem não chega; para
 * "55 73 XXXX-XXXX" chega (testado em 20/12/2026 com o número do Arthur).
 * DDD 11 a 28 mantém o 9. Número de fora do Brasil segue como está.
 */
export function numeroDoWhatsapp(telefone: string): string {
  const d = telefone.replace(/\D/g, "");
  if (d.length === 13 && d.startsWith("55") && d[4] === "9" && Number(d.slice(2, 4)) >= 31) {
    return d.slice(0, 4) + d.slice(5);
  }
  return d;
}

/** Quem tem telefone cadastrado, login ativo e o aviso ligado. */
async function destinos(usuarios: string[]): Promise<Destino[]> {
  const admin = criarClienteAdmin();
  const { data, error } = await admin.from("v_whatsapp_destino").select("usuario_id, nome, telefone").in("usuario_id", usuarios);
  if (error) {
    console.error("whatsapp: destinos —", error.message);
    return [];
  }
  return (data ?? []) as Destino[];
}

/**
 * Manda o aviso para os logins indicados. Devolve quantos saíram.
 * Cada envio é uma chamada à Meta (modelo é sempre um a um), então vão
 * todos em paralelo; falha de um não derruba os outros.
 */
export async function enviarWhatsapp(usuarios: string[], aviso: { titulo: string; whatsapp: AvisoWhatsapp; tag?: string }): Promise<number> {
  try {
    if (!whatsappConfigurado() || usuarios.length === 0) return 0;
    const modelo = MODELOS[aviso.whatsapp.modelo];
    const valores = aviso.whatsapp.lacunas.map((t) => lacuna(t));
    if (valores.length !== modelo.lacunas) {
      console.error(`whatsapp: ${modelo.nome} pede ${modelo.lacunas} lacunas, vieram ${valores.length}`);
      return 0;
    }
    const lista = await destinos(usuarios);
    if (lista.length === 0) return 0;

    const token = process.env.WHATSAPP_TOKEN!.trim();
    const telefoneId = process.env.WHATSAPP_PHONE_ID!.trim();
    const componentes = [{ type: "body", parameters: valores.map((text) => ({ type: "text", text })) }];

    const admin = criarClienteAdmin();
    const envios = await Promise.all(
      lista.map(async (d) => {
        const registro = {
          usuario_id: d.usuario_id,
          telefone: numeroDoWhatsapp(d.telefone),
          modelo: modelo.nome,
          titulo: lacuna(aviso.titulo, 120),
          corpo: valores.join(" | ").slice(0, 300),
          tag: aviso.tag ?? null,
        };
        try {
          const r = await fetch(`https://graph.facebook.com/${VERSAO}/${telefoneId}/messages`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              to: registro.telefone,
              type: "template",
              template: { name: modelo.nome, language: { code: IDIOMA }, components: componentes },
            }),
            signal: AbortSignal.timeout(8000),
          });
          const corpoResposta = (await r.json().catch(() => null)) as
            | { messages?: { id?: string }[]; error?: { message?: string; error_user_msg?: string } }
            | null;
          const erro = !r.ok
            ? corpoResposta?.error?.error_user_msg || corpoResposta?.error?.message || `HTTP ${r.status}`
            : null;
          if (erro) console.error(`whatsapp: ${d.nome ?? d.usuario_id} —`, erro);
          await admin.from("whatsapp_envios").insert({ ...registro, ok: !erro, erro, wamid: corpoResposta?.messages?.[0]?.id ?? null });
          return erro ? 0 : 1;
        } catch (e) {
          const erro = e instanceof Error ? e.message : String(e);
          console.error(`whatsapp: ${d.nome ?? d.usuario_id} —`, erro);
          await admin.from("whatsapp_envios").insert({ ...registro, ok: false, erro });
          return 0;
        }
      }),
    );
    return envios.reduce<number>((a, b) => a + b, 0);
  } catch (e) {
    console.error("whatsapp:", e);
    return 0;
  }
}
