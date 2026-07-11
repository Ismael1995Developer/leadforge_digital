import { type Metadata } from "next";
import { META_VERIFICATIONS } from "../../src/lib/tracking/config";

export const baseMetadata: Metadata = {
  metadataBase: new URL("https://leadforgedigital.com.br/"),
  title: "José Ismael Correia — Desenvolvedor Front-end & Analista de Sistemas",
  description:
    "Desenvolvedor Front-end em JavaScript, TypeScript, React e Next.js. Trabalho na MyFamily Brasil como Analista de Sistemas. Serviços: Landing Pages, Manutenção de Sites, Marketing Digital (Google/Meta Ads) e Projetos Fotovoltaicos/Elétricos em Caxias do Sul, RS.",
  keywords: [
    "desenvolvedor front-end",
    "JavaScript",
    "TypeScript",
    "React",
    "Next.js",
    "landing page",
    "marketing digital",
    "Google Ads",
    "Meta Ads",
    "projeto fotovoltaico",
    "projeto elétrico",
    "desenvolvimento web",
    "SEO",
    "performance web",
    "Caxias do Sul",
    "Rio Grande do Sul",
    "RS",
    "Brasil",
    "desenvolvedor web Caxias do Sul",
    "programador Caxias do Sul",
    "freelancer Caxias do Sul",
  ],
  authors: [{ name: "José Ismael Correia" }],
  creator: "José Ismael Correia",
  publisher: "José Ismael Correia",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/faicon.png", sizes: "32x32", type: "image/png" },
    ],
    apple: [{ url: "/faicon192.png", sizes: "192x192", type: "image/png" }],
    other: [
      {
        rel: "icon",
        url: "/faicon.png",
        sizes: "16x16",
        type: "image/png",
      },
      {
        rel: "icon",
        url: "/faicon192.png",
        sizes: "192x192",
        type: "image/png",
      },
    ],
  },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    url: "https://leadforgedigital.com.br/",
    title:
      "José Ismael Correia — Desenvolvedor Front-end & Analista de Sistemas",
    description:
      "Desenvolvedor Front-end em JavaScript, TypeScript, React e Next.js. Trabalho na MyFamily Brasil como Analista de Sistemas. Serviços: Landing Pages, Manutenção de Sites, Marketing Digital e Projetos Fotovoltaicos/Elétricos em Caxias do Sul, RS.",
    siteName: "José Ismael Correia - Portfólio",
    images: [
      {
        url: "/logo-leadforge.png", // Logo principal para aparecer no Google
        width: 1200,
        height: 630,
        alt: "José Ismael Correia - Logo",
      },
      {
        url: "/og-image.jpg", // Fallback para imagem OG
        width: 1200,
        height: 630,
        alt: "José Ismael Correia - Desenvolvedor Front-end",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title:
      "José Ismael Correia — Desenvolvedor Front-end & Analista de Sistemas",
    description:
      "Desenvolvedor Front-end em JavaScript, TypeScript, React e Next.js. Trabalho na MyFamily Brasil como Analista de Sistemas. Serviços: Landing Pages, Manutenção de Sites, Marketing Digital e Projetos Fotovoltaicos/Elétricos em Caxias do Sul, RS.",
    images: ["/logo-leadforge.png"], // Logo no Twitter também
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  verification: {
    google: META_VERIFICATIONS.google || undefined,
    // Adicionar outras verificações se necessário
    // bing: META_VERIFICATIONS.bing || undefined,
    // yandex: META_VERIFICATIONS.yandex || undefined,
  },
};

export const structuredData = {
  "@context": "https://schema.org",
  "@type": "Person",
  name: "José Ismael Correia",
  jobTitle: "Desenvolvedor Front-end & Analista de Sistemas",
  description:
    "Desenvolvedor Front-end em JavaScript, TypeScript, React e Next.js. Trabalho na MyFamily Brasil como Analista de Sistemas. Também atuo com Marketing Digital e Projetos Fotovoltaicos/Elétricos em Caxias do Sul, RS.",
  url: "https://leadforgedigital.com.br/",
  image: "https://leadforgedigital.com.br/logo-leadforge.png", // Logo para aparecer no Google
  email: "ismael1995internacional@gmail.com",
  address: {
    "@type": "PostalAddress",
    streetAddress: "Rua Henrique Leonard, 645",
    addressLocality: "Caxias do Sul",
    addressRegion: "Rio Grande do Sul",
    addressCountry: "BR",
    postalCode: "95020-000",
  },
  sameAs: [
    "https://github.com/Ismael1995Developer",
    "https://www.linkedin.com/in/joseismaelcorreia/",
  ],
  knowsAbout: [
    "JavaScript",
    "TypeScript",
    "React",
    "Next.js",
    "Node.js",
    "HTML5",
    "CSS3",
    "MongoDB",
    "Marketing Digital",
    "Google Ads",
    "Meta Ads",
    "Projetos Fotovoltaicos",
    "Projetos Elétricos",
  ],
  hasOccupation: {
    "@type": "Occupation",
    name: "Desenvolvedor Front-end",
    description:
      "Desenvolvimento de aplicações web modernas com foco em performance e conversão",
    occupationLocation: {
      "@type": "City",
      name: "Caxias do Sul",
      addressRegion: "Rio Grande do Sul",
      addressCountry: "BR",
    },
  },
  worksFor: [
    {
      "@type": "Organization",
      name: "MyFamily Brasil",
      address: {
        "@type": "PostalAddress",
        addressLocality: "Caxias do Sul",
        addressRegion: "Rio Grande do Sul",
        addressCountry: "BR",
      },
    },
  ],
  alumniOf: [
    {
      "@type": "EducationalOrganization",
      name: "Uniftec",
      description: "Análise e Desenvolvimento de Sistemas",
    },
    {
      "@type": "EducationalOrganization",
      name: "Uniftec",
      description: "Eletrotécnica",
    },
  ],
};

// Dados estruturados da Organization com logo para aparecer no Google
export const organizationStructuredData = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "José Ismael Correia - Desenvolvedor Front-end",
  url: "https://leadforgedigital.com.br/",
  logo: "https://leadforgedigital.com.br/logo-leadforge.png", // Logo da organização
  image: "https://leadforgedigital.com.br/logo-leadforge.png",
  description:
    "Desenvolvedor Front-end especializado em JavaScript, TypeScript, React e Next.js. Serviços: Landing Pages, Manutenção de Sites, Marketing Digital e Projetos Fotovoltaicos/Elétricos em Caxias do Sul, RS.",
  address: {
    "@type": "PostalAddress",
    streetAddress: "Rua Henrique Leonard, 645",
    addressLocality: "Caxias do Sul",
    addressRegion: "Rio Grande do Sul",
    addressCountry: "BR",
    postalCode: "95020-000",
  },
  contactPoint: {
    "@type": "ContactPoint",
    contactType: "customer service",
    areaServed: "BR",
    availableLanguage: ["pt-BR"],
  },
  sameAs: [
    "https://github.com/Ismael1995Developer",
    "https://www.linkedin.com/in/joseismaelcorreia/",
  ],
};
