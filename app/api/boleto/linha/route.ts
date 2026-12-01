import { NextResponse } from "next/server";

import { usuarioDaSessao } from "@/lib/perfil";
import { veValores } from "@/lib/tipos";
import { relerLinha } from "@/lib/boleto/ler";
import { criarClienteServidor } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

const TAMANHO_MAXIMO = 25 * 1024 * 1024;
const TIPOS = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

function tipoPeloNome(caminho: string): string | null {
  const ext = caminho.toLowerCase().split(".").pop();
  if (ext === "pdf") return "application/pdf";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  return null;
}

/**
 * "Reler o código": só a linha digitável. Recebe o arquivo (`arquivo`) ou o
 * boleto já guardado (`caminho`, no bucket comprovantes — baixado com a
 * sessão de quem pede, então a RLS do armazenamento vale).
 */
export async function POST(request: Request) {
  const { user, usuario } = await usuarioDaSessao();
  if (!user || !usuario?.ativo || !veValores(usuario.perfil)) return NextResponse.json({ erro: "Sem acesso." }, { status: 403 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ erro: "Envio inválido." }, { status: 400 });
  }

  let bytes: Buffer;
  let tipo: string | null;
  const arquivo = form.get("arquivo");
  const caminho = String(form.get("caminho") ?? "").trim();
  if (arquivo instanceof File) {
    if (arquivo.size > TAMANHO_MAXIMO) return NextResponse.json({ erro: "Arquivo maior que 25 MB." }, { status: 413 });
    bytes = Buffer.from(await arquivo.arrayBuffer());
    tipo = arquivo.type;
  } else if (caminho) {
    tipo = tipoPeloNome(caminho);
    const supabase = await criarClienteServidor();
    const { data, error } = await supabase.storage.from("comprovantes").download(caminho);
    if (error || !data) return NextResponse.json({ erro: "Não consegui abrir o boleto guardado." }, { status: 404 });
    bytes = Buffer.from(await data.arrayBuffer());
  } else {
    return NextResponse.json({ erro: "Mande o boleto." }, { status: 400 });
  }
  if (!tipo || !TIPOS.has(tipo)) return NextResponse.json({ erro: "O boleto precisa ser foto ou PDF." }, { status: 400 });

  try {
    const r = await relerLinha(bytes, tipo);
    if (!r) return NextResponse.json({ linha: null, fonte: null });
    return NextResponse.json({ linha: r.linha.digitos, fonte: r.fonte, vencimento: r.linha.vencimento, valor: r.linha.valor });
  } catch (erro) {
    return NextResponse.json({ erro: erro instanceof Error ? erro.message : "Falha na leitura." }, { status: 502 });
  }
}
