import type { Metadata } from "next";
import localFont from "next/font/local";
import "../styles/globals.css";
import { LeadDialogProvider } from "@website/components/shared/LeadDialogProvider";
import { SitePackageLeadDialogProvider } from "@website/components/shared/SitePackageLeadDialogProvider";
import { AppProviders } from "@website/components/shared/AppProviders";
import { PendingSectionScroll } from "@website/components/shared/SectionLink";
import { META_VERIFICATIONS } from "@backend/lib/tracking";
import { GoogleAnalytics } from "@website/components/tracking/GoogleAnalytics";
import { MetaPixel } from "@website/components/tracking/MetaPixel";
import { UmamiAnalytics } from "@website/components/tracking/UmamiAnalytics";
import { WebVitalsReporter } from "@website/components/tracking/WebVitalsReporter";
import { CookieBanner } from "@website/features/cookies/components";
import {
  AnalyticsOnly,
  PublicOnly,
} from "@website/components/tracking/PublicOnly";
import {
  EMPRESA,
  SITE_URL,
  SUFIXO_MARCA_TITULO,
  organizacaoSchema,
  websiteSchema,
} from "@backend/lib/site";

// Montserrat self-hosted (OFL). `next/font/google` baixa o CSS no `next build`
// e o loader quebra com TypeError (null[1]) quando o Google devolve URL de
// fonte sem extensão — flaky no CI. Arquivos locais evitam essa rede.
// Feature-045.12: só os pesos usados (o 300/`font-light` não aparece no
// código e era pré-carregado em toda página).
const montserrat = localFont({
  src: [
    { path: "./fonts/montserrat-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/montserrat-latin-500-normal.woff2", weight: "500" },
    { path: "./fonts/montserrat-latin-600-normal.woff2", weight: "600" },
    { path: "./fonts/montserrat-latin-700-normal.woff2", weight: "700" },
    { path: "./fonts/montserrat-latin-800-normal.woff2", weight: "800" },
  ],
  style: "normal",
  variable: "--font-montserrat",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default:
      "LeadForge Digital — Marketing, Automação e Sites para Pequenos Negócios",
    // As páginas informam só o próprio assunto; a marca é anexada aqui.
    // Repetir "LeadForge Digital" no title da página gera duplicação
    // ("Assunto — LeadForge Digital | LeadForge Digital") e come caracteres
    // úteis do snippet.
    // Mesmo sufixo que `tituloDaPagina` conta para decidir se a marca cabe.
    template: `%s${SUFIXO_MARCA_TITULO}`,
  },
  description:
    "Agência de marketing digital: tráfego pago, criação de sites, CRM, automação e SEO local para pequenos negócios gerarem leads e organizarem o atendimento.",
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
  // O favicon anterior (/icon.svg, 120 kB) não era vetorial: era o PNG de
  // 512×512 embutido em base64 dentro de um wrapper SVG — sem ganho de vetor e
  // ~33% inflado pela codificação. Como carrega em toda página, era desperdício
  // puro de banda. Substituído por PNGs no tamanho de uso.
  icons: {
    icon: [
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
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
    siteName: EMPRESA.nome,
    url: SITE_URL,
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
    title: "LeadForge Digital — Marketing, Automação e Sites",
    description:
      "Tráfego pago, criação de sites, CRM e automação para pequenos negócios.",
    images: ["/og-image.jpg"],
  },
  other: {
    "geo.region": "BR-RS",
    "geo.placename": "Caxias do Sul",
    "geo.position": "-29.1678;-51.1794",
    ICBM: "-29.1678, -51.1794",
  },
  // Meta tags de verificação de propriedade (Search Console, Bing, Yandex,
  // Facebook/Meta Business). Bing tem fallback público em
  // META_VERIFICATIONS.bing; as demais só aparecem se a env var estiver
  // setada (ver Back_end/src/lib/tracking/config.ts).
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

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" className={montserrat.variable} suppressHydrationWarning>
      {/* suppressHydrationWarning: extensões de navegador (ex.: ClickUp) injetam
          classes/atributos no <body> antes da hidratação — não é estado da app. */}
      <body className="font-sans antialiased" suppressHydrationWarning>
        {/* Entidades sitewide (organização + site) com @id estável, para que os
            schemas de página (Service, FAQPage, BreadcrumbList) apontem pra elas
            em vez de repetir os dados da empresa e arriscar divergir.
            No COMEÇO do <body>: depois da página, o bloco ficava a ~255 KB do
            topo na home, e quem lê o HTML (buscador, IA) chega nele por último. */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify([organizacaoSchema, websiteSchema]),
          }}
        />
        <AppProviders>
          <LeadDialogProvider>
            <SitePackageLeadDialogProvider>
              {children}
            </SitePackageLeadDialogProvider>
          </LeadDialogProvider>
        </AppProviders>
        {/* Feature-045.7: analytics e consentimento só no site público. */}
        <PublicOnly>
          <AnalyticsOnly>
            <GoogleAnalytics />
            <MetaPixel />
            <UmamiAnalytics />
            <WebVitalsReporter />
          </AnalyticsOnly>
          <CookieBanner />
        </PublicOnly>
        <PendingSectionScroll />
      </body>
    </html>
  );
}
