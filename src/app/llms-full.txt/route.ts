/**
 * GET /llms-full.txt — a versão completa do /llms.txt: o texto inteiro das
 * páginas de serviço e de atendimento por região, das mesmas fontes (ver
 * `src/lib/llms.ts`). Rota pública de propósito, como o robots.txt.
 */
import { montarLlmsFullTxt, respostaDeTexto } from "@/lib/llms";

export const dynamic = "force-static";

export function GET() {
  return respostaDeTexto(montarLlmsFullTxt());
}
