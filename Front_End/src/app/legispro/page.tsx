import type { Metadata } from "next";
import { LegisproView } from "@website/views/LegisproView";
import { SITE_URL, EMPRESA } from "@backend/lib/site";
import { LEGISPRO, LEGISPRO_SEO } from "@website/content/legispro";

/**
 * Landing do Legispro. Texto e SEO vêm de `content/legispro`; mesma página
 * de `WebSite/src/pages/legispro.astro`. Em produção o site é servido pelo
 * Next: sem esta rota, `/legispro` (menu, rodapé, sitemap) respondia 404
 * (Bug-028). Estática: não lê banco (sem preço nesta página).
 */
export const metadata: Metadata = {
  title: { absolute: LEGISPRO_SEO.title },
  description: LEGISPRO_SEO.description,
  alternates: {
    canonical: "https://legispro.leadforgedigital.com.br/",
  },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: `${SITE_URL}${LEGISPRO.path}`,
    title: LEGISPRO_SEO.title,
    description: LEGISPRO_SEO.description,
    images: ["/og-image.jpg"],
  },
  twitter: {
    card: "summary_large_image",
    title: LEGISPRO_SEO.title,
    description: LEGISPRO_SEO.description,
    images: ["/og-image.jpg"],
  },
};

export default function LegisproPage() {
  // Sem botão "Entrar" na landing: o login fica no menu "Entrar" do cabeçalho.
  return <LegisproView />;
}
