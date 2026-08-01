import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // Só entram aqui rotas que não devem ser NEM rastreadas: área logada,
        // APIs e fluxos utilitários. Páginas que precisam sair do índice (as
        // de token, por exemplo) usam `robots: { index: false }` no metadata
        // da própria rota — bloquear no robots.txt impediria o Google de ler
        // o noindex e a URL continuaria indexada.
        disallow: [
          "/api/",
          "/dashboard/",
          "/login",
          "/recuperar-senha",
          "/redefinir-senha",
          "/pagamento/",
          "/_next/static/chunks/",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
