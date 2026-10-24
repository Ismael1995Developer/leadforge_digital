import type { Metadata } from "next";
import {
  ShieldCheck,
  Gauge,
  Smartphone,
  Search,
  MessageCircle,
  Share2,
  BarChart3,
} from "lucide-react";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { DiagnosticoClient } from "@website/components/diagnostico/DiagnosticoClient";
import { tituloDaPagina } from "@backend/lib/site";

const URL = "https://leadforgedigital.com.br/diagnostico";
const TITLE = "Diagnóstico Digital Gratuito — Analise seu Site em Segundos";
const DESCRIPTION =
  "Análise gratuita e instantânea da presença digital do seu site: segurança (HTTPS), velocidade, SEO, adaptação ao celular e canais de contato. Receba uma nota de 0 a 100 e o que melhorar — sem instalar nada.";

export const metadata: Metadata = {
  title: tituloDaPagina(TITLE),
  description: DESCRIPTION,
  keywords: [
    "diagnóstico digital gratuito",
    "análise de site grátis",
    "teste de SEO do site",
    "análise de presença digital",
    "meu site está bom",
    "teste de velocidade de site",
    "site responsivo mobile",
    "consultoria digital Caxias do Sul",
    "auditoria de site grátis",
  ],
  alternates: { canonical: "/diagnostico" },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/diagnostico",
    type: "website",
    siteName: "LeadForge Digital",
    locale: "pt_BR",
    images: [{ url: "/logo-leadforge.png", alt: "LeadForge Digital" }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: ["/logo-leadforge.png"],
  },
};

const ANALISA = [
  {
    icon: ShieldCheck,
    t: "Segurança (HTTPS)",
    d: "Verifica o certificado SSL — essencial para a confiança do cliente e para o Google.",
  },
  {
    icon: Gauge,
    t: "Velocidade",
    d: "Mede o tempo de resposta do site. Páginas lentas perdem visitantes e vendas.",
  },
  {
    icon: Smartphone,
    t: "Adaptação ao celular",
    d: "Confere se o site é responsivo — onde está a maioria dos seus acessos.",
  },
  {
    icon: Search,
    t: "SEO básico",
    d: "Título e descrição que o Google usa para ranquear e exibir o seu site.",
  },
  {
    icon: MessageCircle,
    t: "Canais de contato",
    d: "Detecta WhatsApp ou telefone clicável para o cliente falar com você na hora.",
  },
  {
    icon: Share2,
    t: "Compartilhamento",
    d: "Open Graph: se o link gera prévia bonita em redes sociais e no WhatsApp.",
  },
  {
    icon: BarChart3,
    t: "Rastreamento",
    d: "Analytics/Pixel para medir de onde vêm os clientes e o retorno do marketing.",
  },
];

const FAQ = [
  {
    q: "O diagnóstico digital é realmente gratuito?",
    a: "Sim, é 100% gratuito e sem compromisso. Você informa o endereço do site e recebe a análise na hora, direto na tela.",
  },
  {
    q: "O que o diagnóstico analisa?",
    a: "Segurança (HTTPS/SSL), velocidade de carregamento, adaptação ao celular, SEO básico (título e descrição), canais de contato (WhatsApp/telefone), compartilhamento em redes (Open Graph) e rastreamento (Google Analytics/Pixel).",
  },
  {
    q: "Preciso instalar algo ou dar acesso ao meu site?",
    a: "Não. A análise é feita a partir do endereço público do seu site, sem instalar nada e sem pedir senhas ou acessos.",
  },
  {
    q: "Quanto tempo leva?",
    a: "Segundos. O resultado aparece na própria página, com uma nota de 0 a 100 e a lista do que está bom e do que dá para melhorar.",
  },
  {
    q: "E se eu ainda não tiver um site?",
    a: "Sem problema — isso já é um diagnóstico importante. A LeadForge Digital ajuda a criar a sua presença digital do zero, pensada para gerar contatos.",
  },
  {
    q: "Meus dados estão seguros?",
    a: "Sim. Você autoriza o contato ao enviar, e os dados são usados apenas para essa finalidade, conforme a nossa Política de Privacidade.",
  },
];

const webAppSchema = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "Diagnóstico Digital Gratuito — LeadForge Digital",
  url: URL,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  offers: { "@type": "Offer", price: "0", priceCurrency: "BRL" },
  provider: {
    "@type": "Organization",
    name: "LeadForge Digital",
    url: "https://leadforgedigital.com.br",
  },
  description: DESCRIPTION,
};

const faqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ.map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.a },
  })),
};

export default function DiagnosticoPage() {
  return (
    <>
      <HeaderHome />
      <main className="min-h-screen bg-gradient-to-b from-navy-50 to-white pt-24 dark:from-navy-950 dark:to-navy-900">
        <section className="container mx-auto px-4 pb-16 sm:px-6 lg:px-8">
          <div className="mx-auto mb-8 max-w-2xl text-center">
            <span className="inline-block rounded-full bg-orange-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-orange-500">
              Gratuito
            </span>
            <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-navy-900 dark:text-white sm:text-4xl">
              Diagnóstico digital do seu site
            </h1>
            <p className="mt-3 text-base text-navy-800/80 dark:text-navy-100/60">
              Em segundos, veja como está a presença digital do seu negócio:
              segurança, velocidade, SEO, adaptação ao celular e canais de
              contato — com uma nota e o que melhorar.
            </p>
          </div>

          <DiagnosticoClient />
        </section>

        {/* O que analisamos */}
        <section className="container mx-auto px-4 pb-16 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-4xl">
            <h2 className="mb-6 text-center text-2xl font-bold text-navy-900 dark:text-white">
              O que o diagnóstico analisa
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {ANALISA.map((item) => (
                <div
                  key={item.t}
                  className="rounded-xl border border-navy-200 bg-white p-5 dark:border-white/10 dark:bg-navy-900"
                >
                  <item.icon className="mb-3 h-6 w-6 text-orange-500" />
                  <h3 className="text-sm font-semibold text-navy-900 dark:text-white">
                    {item.t}
                  </h3>
                  <p className="mt-1 text-sm text-navy-800/60 dark:text-navy-100/50">
                    {item.d}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="container mx-auto px-4 pb-20 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-3xl">
            <h2 className="mb-6 text-center text-2xl font-bold text-navy-900 dark:text-white">
              Perguntas frequentes
            </h2>
            <div className="space-y-3">
              {FAQ.map((f) => (
                <details
                  key={f.q}
                  className="group rounded-xl border border-navy-200 bg-white p-4 dark:border-white/10 dark:bg-navy-900"
                >
                  <summary className="cursor-pointer list-none text-sm font-semibold text-navy-900 marker:hidden dark:text-white">
                    {f.q}
                  </summary>
                  <p className="mt-2 text-sm text-navy-800/80 dark:text-navy-100/60">
                    {f.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>
      <Footer />

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webAppSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
    </>
  );
}
