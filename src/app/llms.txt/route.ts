/**
 * GET /llms.txt — o site em Markdown para leitores de IA, gerado das mesmas
 * fontes das páginas (ver `Back_end/src/lib/llms.ts`). Rota pública de propósito, como
 * o robots.txt e o sitemap.
 */
import { montarLlmsTxt, respostaDeTexto } from "@backend/lib/llms";

export const dynamic = "force-static";

export function GET() {
  return respostaDeTexto(montarLlmsTxt());
}
