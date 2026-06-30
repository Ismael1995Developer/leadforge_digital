import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = "https://ismaelcode.dev.br";

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/icon.svg", "/logo-leadforge.png"],
        disallow: ["/api/", "/_next/", "/admin/", "/private/", "/painel/"],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
