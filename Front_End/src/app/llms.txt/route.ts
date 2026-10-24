/**
 * GET /llms.txt — o site em Markdown para leitores de IA, gerado das mesmas
 * fontes das páginas (ver `WebSite/src/seo/llms.ts`). Rota pública de propósito, como
 * o robots.txt e o sitemap.
 */
import { montarLlmsTxt, respostaDeTexto } from "@website/seo/llms";

export const dynamic = "force-static";

export function GET() {
  return respostaDeTexto(montarLlmsTxt());
}
