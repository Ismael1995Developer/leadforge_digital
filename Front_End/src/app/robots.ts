import type { MetadataRoute } from "next";
import { SITE_URL } from "@backend/lib/site";

/**
 * Só entram aqui rotas que não devem ser NEM rastreadas: área logada, APIs e
 * fluxos utilitários. Páginas que precisam sair do índice (as de token, por
 * exemplo) usam `robots: { index: false }` no metadata da própria rota —
 * bloquear no robots.txt impediria o Google de ler o noindex e a URL
 * continuaria indexada.
 */
const PRIVADOS = [
  "/api/",
  "/dashboard/",
  "/login",
  "/recuperar-senha",
  "/redefinir-senha",
  "/verificar-email",
  "/convite",
  "/pagamento/",
];

/**
 * Robôs de IA com regra explícita, liberados: o site quer ser lido e citado.
 * O `*` já os libera, mas um grupo com nome SUBSTITUI o `*` para aquele robô
 * (não soma) — por isso o grupo repete os mesmos bloqueios da área privada.
 * A lista explícita documenta a decisão e sobrevive a um `Disallow` futuro no
 * `*`. Google-Extended e Applebot-Extended não são robôs, são chaves de
 * permissão de uso em IA; entram pelo mesmo motivo.
 */
export const ROBOS_DE_IA = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "anthropic-ai",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
  "meta-externalagent",
  "DuckAssistBot",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: PRIVADOS },
      { userAgent: ROBOS_DE_IA, allow: "/", disallow: PRIVADOS },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
