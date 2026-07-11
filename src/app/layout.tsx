import type { Metadata } from "next";
import { Montserrat } from "next/font/google";
import "../styles/globals.css";
import { LeadDialogProvider } from "@/components/shared/LeadDialogProvider";
import { GoogleAnalytics, META_VERIFICATIONS } from "@/lib/tracking";

const montserrat = Montserrat({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800"],
  variable: "--font-montserrat",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://leadforgedigital.com.br"),
  title: {
    default:
      "LeadForge Digital — Marketing, Automação e Sites para Pequenos Negócios em Caxias do Sul",
    template: "%s | LeadForge Digital",
  },
  description:
    "Agência de marketing digital em Caxias do Sul (RS): tráfego pago, criação de sites, CRM, automação e SEO local para pequenos negócios da Serra Gaúcha gerarem leads e organizarem o atendimento.",
  keywords: [
    "agência de marketing digital Caxias do Sul",
    "criação de sites Caxias do Sul",
    "tráfego pago Caxias do Sul",
    "Google Ads Caxias do Sul",
    "Meta Ads Serra Gaúcha",
    "SEO local Caxias do Sul",
    "automação de marketing",
    "CRM para pequenos negócios",
    "site para advogado Caxias do Sul",
    "marketing digital RS",
    "LeadForge Digital",
  ],
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/logo-leadforge.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/logo-leadforge.png", sizes: "512x512" }],
  },
  manifest: "/manifest.json",
  // Canonical auto-referente por rota ("./" resolve pro path atual sobre o
  // metadataBase) — páginas podem sobrescrever se precisarem.
  alternates: {
    canonical: "./",
  },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: "LeadForge Digital",
    url: "https://leadforgedigital.com.br",
    // og-image real 1200x630 — antes usava o logo quadrado 512px, que fica
    // cortado no compartilhamento do WhatsApp/LinkedIn.
    images: [
      {
        url: "/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "LeadForge Digital — Marketing, Automação e Sites",
        type: "image/jpeg",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "LeadForge Digital — Marketing, Automação e Sites em Caxias do Sul",
    description:
      "Tráfego pago, criação de sites, CRM e automação para pequenos negócios da Serra Gaúcha.",
    images: ["/og-image.jpg"],
  },
  other: {
    "geo.region": "BR-RS",
    "geo.placename": "Caxias do Sul",
    "geo.position": "-29.1678;-51.1794",
    ICBM: "-29.1678, -51.1794",
  },
  // Meta tags de verificação de propriedade (Search Console, Bing, Yandex,
  // Facebook/Meta Business) — cada uma só aparece se a env var correspondente
  // estiver setada (ver src/lib/tracking/config.ts).
  verification: {
    google: META_VERIFICATIONS.google || undefined,
    other: {
      ...(META_VERIFICATIONS.bing
        ? { "msvalidate.01": META_VERIFICATIONS.bing }
        : {}),
      ...(META_VERIFICATIONS.yandex
        ? { "yandex-verification": META_VERIFICATIONS.yandex }
        : {}),
      ...(META_VERIFICATIONS.facebook
        ? { "facebook-domain-verification": META_VERIFICATIONS.facebook }
        : {}),
    },
  },
};

const localBusinessSchema = {
  "@context": "https://schema.org",
  "@type": ["LocalBusiness", "MarketingAgency"],
  name: "LeadForge Digital",
  url: "https://leadforgedigital.com.br",
  email: "contato@ismaelcode.dev.br",
  // Mesmo número do WhatsApp de vendas (PLATAFORMA.whatsapp).
  telephone: "+55-54-99149-2210",
  logo: "https://leadforgedigital.com.br/logo-leadforge.png",
  image: "https://leadforgedigital.com.br/og-image.jpg",
  // sameAs liga a entidade aos perfis oficiais — sinal de autoridade
  // pro Google e pra respostas de IA (IAO).
  sameAs: [
    "https://www.instagram.com/leadforge_digitalbrasil/",
    "https://www.linkedin.com/in/joseismaelcorreia/",
  ],
  description:
    "Agência de marketing digital especializada em pequenos negócios: tráfego pago, sites, CRM, automação e SEO local em Caxias do Sul e Serra Gaúcha.",
  address: {
    "@type": "PostalAddress",
    streetAddress: "Rua Santo Dalfovo",
    addressLocality: "Caxias do Sul",
    addressRegion: "RS",
    postalCode: "95080-330",
    addressCountry: "BR",
  },
  geo: {
    "@type": "GeoCoordinates",
    latitude: -29.1678,
    longitude: -51.1794,
  },
  areaServed: [
    {
      "@type": "City",
      name: "Caxias do Sul",
    },
    {
      "@type": "State",
      name: "Rio Grande do Sul",
    },
    {
      "@type": "Country",
      name: "Brasil",
    },
  ],
  priceRange: "$$",
  openingHoursSpecification: [
    {
      "@type": "OpeningHoursSpecification",
      dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
      opens: "08:00",
      closes: "18:00",
    },
  ],
  knowsAbout: [
    "Marketing Digital",
    "Google Ads",
    "Meta Ads",
    "SEO Local",
    "Criação de Sites",
    "CRM",
    "Automação de Marketing",
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" className={montserrat.variable}>
      {/* suppressHydrationWarning: extensões de navegador (ex.: ClickUp) injetam
          classes/atributos no <body> antes da hidratação — não é estado da app. */}
      <body className="font-sans antialiased" suppressHydrationWarning>
        <LeadDialogProvider>{children}</LeadDialogProvider>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(localBusinessSchema),
          }}
        />
        <GoogleAnalytics />
      </body>
    </html>
  );
}
