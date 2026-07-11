import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = "https://leadforgedigital.com.br";

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/icon.svg", "/logo-leadforge.png"],
        // O painel interno fica em /dashboard (a versão antiga bloqueava
        // /painel/, rota que nem existe). Login/recuperação e o formulário
        // de chamados são páginas utilitárias — fora do índice.
        disallow: [
          "/api/",
          "/dashboard/",
          "/login",
          "/recuperar-senha",
          "/redefinir-senha",
          "/abrir-chamado/",
          "/ferramentas/*/resultado/",
          "/proposta/",
        ],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
