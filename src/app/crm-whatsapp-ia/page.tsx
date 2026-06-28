import type { Metadata } from "next";
import Link from "next/link";
import HeaderHome from "../../components/layout/HeaderHome";
import { Footer } from "../../components/layout/Footer";
import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { PlanosPricing } from "../../components/plataforma/PlanosPricing";
import { PlataformaFAQ } from "../../components/plataforma/PlataformaFAQ";
import { LeadCtaButton } from "../../components/shared/LeadCtaButton";
import {
  Bot,
  FileText,
  Radar,
  Workflow,
  BarChart3,
  MessagesSquare,
  MessageCircle,
  ArrowRight,
  Check,
  ShieldCheck,
  Clock,
  Zap,
  PlugZap,
  Sparkles,
} from "lucide-react";
import {
  PLATAFORMA,
  RECURSOS,
  PLANOS,
  precoInicial,
  type Recurso,
} from "../../content/plataforma";

const BASE_URL = "https://ismaelcode.dev.br";
const PAGE_PATH = "/crm-whatsapp-ia";

export const metadata: Metadata = {
  title: "CRM com IA no WhatsApp para Vender Mais | LeadForge Digital",
  description:
    "Atenda no WhatsApp com inteligência artificial e CRM integrados. A IA responde, qualifica leads 24h e preenche o CRM sozinha. Teste 7 dias grátis.",
  keywords: [
    "CRM para WhatsApp",
    "IA no WhatsApp",
    "agente de IA WhatsApp",
    "automação de atendimento WhatsApp",
    "chatbot com IA",
    "sistema de atendimento WhatsApp",
    "CRM com inteligência artificial",
    "funil de vendas WhatsApp",
    "LeadForge",
  ],
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: "LeadForge Digital",
    url: `${BASE_URL}${PAGE_PATH}`,
    title: "CRM com IA no WhatsApp para Vender Mais | LeadForge Digital",
    description:
      "WhatsApp + IA + CRM em uma só plataforma. A IA atende e qualifica seus leads 24h por dia. Teste 7 dias grátis.",
    images: ["/logo-leadforge.png"],
  },
  twitter: {
    card: "summary_large_image",
    title: "CRM com IA no WhatsApp para Vender Mais | LeadForge Digital",
    description:
      "WhatsApp + IA + CRM em uma só plataforma. A IA atende e qualifica seus leads 24h por dia. Teste 7 dias grátis.",
    images: ["/logo-leadforge.png"],
  },
};

const ICONS: Record<Recurso["icon"], React.ElementType> = {
  radar: Radar,
  workflow: Workflow,
  bot: Bot,
  filetext: FileText,
  barchart: BarChart3,
  messages: MessagesSquare,
  users: MessagesSquare,
  zap: Zap,
};

const PASSOS = [
  {
    icon: PlugZap,
    titulo: "1. Conecte seu WhatsApp",
    descricao:
      "Em poucos minutos, sem instalar nada, você conecta seu número e centraliza o atendimento na plataforma.",
  },
  {
    icon: Bot,
    titulo: "2. A IA começa a atender",
    descricao:
      "O agente de inteligência artificial responde, tira dúvidas e qualifica os leads 24h por dia, no seu tom de voz.",
  },
  {
    icon: BarChart3,
    titulo: "3. Acompanhe e venda mais",
    descricao:
      "Os contatos entram no funil automaticamente. Você acompanha tudo em relatórios e foca em fechar negócio.",
  },
];

const whatsappUrl = `https://wa.me/${PLATAFORMA.whatsapp}?text=${encodeURIComponent(
  PLATAFORMA.whatsappMensagem,
)}`;

export default function CrmWhatsappIaPage() {
  // JSON-LD: produto de software + ofertas (planos) — SEO/GEO/IAO.
  const softwareSchema = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: PLATAFORMA.nome,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    description:
      "Plataforma de WhatsApp com inteligência artificial e CRM da LeadForge Digital: a IA atende e qualifica leads 24h por dia e organiza as vendas em um funil.",
    url: `${BASE_URL}${PAGE_PATH}`,
    publisher: {
      "@type": "Organization",
      name: "LeadForge Digital",
      url: BASE_URL,
    },
    offers: PLANOS.map((plano) => ({
      "@type": "Offer",
      name: plano.nome,
      price: precoInicial(plano).toFixed(2),
      priceCurrency: "BRL",
      url: `${BASE_URL}${PAGE_PATH}#planos`,
      description: plano.tagline,
    })),
  };

  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Início", item: BASE_URL },
      {
        "@type": "ListItem",
        position: 2,
        name: "CRM com IA no WhatsApp",
        item: `${BASE_URL}${PAGE_PATH}`,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(softwareSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }}
      />

      <HeaderHome />
      <main>
        {/* HERO */}
        <Section background="navy" className="relative overflow-hidden pt-28">
          <div className="pointer-events-none absolute -right-32 top-10 h-96 w-96 rounded-full bg-green-500/10 blur-3xl" />
          <div className="pointer-events-none absolute -left-32 bottom-0 h-96 w-96 rounded-full bg-cyan-500/10 blur-3xl" />

          <Container className="relative z-10">
            <div className="grid items-center gap-12 lg:grid-cols-2">
              <div>
                <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-green-400/30 bg-green-400/10 px-4 py-2 text-sm font-semibold text-green-300">
                  <Sparkles className="h-4 w-4" />
                  {PLATAFORMA.tagline}
                </span>

                <h1 className="mb-5 text-4xl font-extrabold leading-tight text-white sm:text-5xl">
                  Venda mais no WhatsApp com{" "}
                  <span className="text-green-400">
                    inteligência artificial
                  </span>{" "}
                  e CRM
                </h1>

                <p className="mb-7 text-lg leading-relaxed text-navy-100/80">
                  O <strong className="text-white">{PLATAFORMA.nome}</strong>{" "}
                  une WhatsApp, IA e CRM em uma só plataforma. Um agente de
                  inteligência artificial atende, responde e qualifica seus
                  leads 24h por dia — e ainda preenche o CRM automaticamente.
                  Pare de perder vendas e organize seu negócio.
                </p>

                <div className="flex flex-col gap-3 sm:flex-row">
                  <Link
                    href="#planos"
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-3.5 text-base font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
                  >
                    Testar {PLATAFORMA.trialDias} dias grátis
                    <ArrowRight className="h-5 w-5" />
                  </Link>
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-green-400/40 px-7 py-3.5 text-base font-semibold text-green-300 transition-colors hover:bg-green-500/10"
                  >
                    <MessageCircle className="h-5 w-5" />
                    Falar no WhatsApp
                  </a>
                </div>

                <div className="mt-7 flex flex-wrap gap-x-6 gap-y-2 text-sm text-navy-100/70">
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="h-4 w-4 text-green-400" />
                    {PLATAFORMA.trialDias} dias grátis
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="h-4 w-4 text-green-400" />
                    Sem instalar nada
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="h-4 w-4 text-green-400" />
                    Cancele quando quiser
                  </span>
                </div>
              </div>

              {/* Mock de conversa */}
              <div className="relative mx-auto w-full max-w-md">
                <div className="rounded-3xl border border-white/10 bg-navy-950/60 p-5 shadow-2xl backdrop-blur">
                  <div className="mb-4 flex items-center gap-3 border-b border-white/10 pb-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-green-500">
                      <MessageCircle className="h-5 w-5 text-white" />
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-white">
                        {PLATAFORMA.nome}
                      </p>
                      <p className="text-xs text-green-400">
                        online · IA ativa
                      </p>
                    </div>
                  </div>
                  <div className="space-y-3 text-sm">
                    <div className="max-w-[80%] rounded-2xl rounded-tl-sm bg-white/10 px-3 py-2 text-navy-100/90">
                      Oi! Vocês atendem hoje?
                    </div>
                    <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-green-500/90 px-3 py-2 text-white">
                      Oi! 👋 Atendemos sim. Já registrei seu contato. Quer que
                      eu te mostre as opções e valores agora?
                    </div>
                    <div className="max-w-[80%] rounded-2xl rounded-tl-sm bg-white/10 px-3 py-2 text-navy-100/90">
                      Pode mandar 🙂
                    </div>
                  </div>
                  <div className="mt-4 flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-2">
                    <Bot className="h-4 w-4 text-cyan-400" />
                    <span className="text-xs text-navy-100/60">
                      IA respondeu em 2 segundos e preencheu o CRM
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </Container>
        </Section>

        {/* RECURSOS / BENEFÍCIOS */}
        <Section background="muted">
          <Container>
            <div className="mb-14 text-center">
              <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                Tudo integrado para vender mais pelo WhatsApp
              </h2>
              <p className="mx-auto max-w-2xl text-lg text-gray-600">
                WhatsApp, inteligência artificial e CRM trabalhando juntos para
                otimizar seu atendimento e aumentar suas conversões.
              </p>
            </div>

            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {RECURSOS.map((r) => {
                const Icon = ICONS[r.icon];
                return (
                  <div
                    key={r.titulo}
                    className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-lg"
                  >
                    <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-green-500 to-cyan-500">
                      <Icon className="h-6 w-6 text-white" />
                    </div>
                    <h3 className="mb-2 text-lg font-bold text-navy-900">
                      {r.titulo}
                    </h3>
                    <p className="text-sm leading-relaxed text-gray-600">
                      {r.descricao}
                    </p>
                  </div>
                );
              })}
            </div>
          </Container>
        </Section>

        {/* COMO FUNCIONA */}
        <Section background="default">
          <Container>
            <div className="mb-14 text-center">
              <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                Comece a usar em 3 passos
              </h2>
              <p className="mx-auto max-w-2xl text-lg text-gray-600">
                Organize seu negócio em poucos dias — sem complicação técnica.
              </p>
            </div>

            <div className="grid gap-8 md:grid-cols-3">
              {PASSOS.map((p) => {
                const Icon = p.icon;
                return (
                  <div key={p.titulo} className="text-center">
                    <div className="mx-auto mb-5 inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-orange-400 shadow-lg">
                      <Icon className="h-8 w-8 text-white" />
                    </div>
                    <h3 className="mb-2 text-xl font-bold text-navy-900">
                      {p.titulo}
                    </h3>
                    <p className="leading-relaxed text-gray-600">
                      {p.descricao}
                    </p>
                  </div>
                );
              })}
            </div>
          </Container>
        </Section>

        {/* PLANOS */}
        <Section background="muted" id="planos">
          <Container>
            <div className="mb-14 text-center">
              <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                Escolha seu plano e teste {PLATAFORMA.trialDias} dias grátis
              </h2>
              <p className="mx-auto max-w-2xl text-lg text-gray-600">
                Planos flexíveis por usuário, com os módulos que o seu negócio
                precisa. Comece grátis e cancele quando quiser.
              </p>
            </div>

            <PlanosPricing />

            <p className="mx-auto mt-8 max-w-2xl text-center text-sm text-gray-500">
              Todos os planos partem de R$24 por usuário/mês mais os módulos do
              plano. Usuários adicionais R$24/mês cada. Sem fidelidade.
            </p>
          </Container>
        </Section>

        {/* GARANTIAS / DIFERENCIAIS RÁPIDOS */}
        <Section background="navy">
          <Container>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  icon: Clock,
                  t: "Atendimento 24h",
                  d: "IA sempre disponível",
                },
                {
                  icon: Zap,
                  t: "Processos automáticos",
                  d: "Menos trabalho manual",
                },
                {
                  icon: BarChart3,
                  t: "Mais conversões",
                  d: "Nenhum lead esquecido",
                },
                {
                  icon: ShieldCheck,
                  t: "Seguro e confiável",
                  d: "Seus dados protegidos",
                },
              ].map((g) => {
                const Icon = g.icon;
                return (
                  <div
                    key={g.t}
                    className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-4"
                  >
                    <span className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-green-500/20 to-cyan-500/20">
                      <Icon className="h-5 w-5 text-green-300" />
                    </span>
                    <div>
                      <p className="font-semibold text-white">{g.t}</p>
                      <p className="text-sm text-navy-100/60">{g.d}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </Container>
        </Section>

        {/* FAQ */}
        <Section background="default">
          <Container>
            <div className="mb-12 text-center">
              <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                Perguntas frequentes
              </h2>
              <p className="mx-auto max-w-2xl text-lg text-gray-600">
                Tudo o que você precisa saber sobre a plataforma de WhatsApp com
                IA e CRM.
              </p>
            </div>
            <PlataformaFAQ />
          </Container>
        </Section>

        {/* CTA FINAL */}
        <Section background="muted">
          <Container>
            <div className="mx-auto max-w-3xl rounded-3xl bg-gradient-to-br from-navy-900 to-navy-950 p-10 text-center shadow-xl">
              <h2 className="mb-4 text-3xl font-bold text-white sm:text-4xl">
                Pronto para parar de perder vendas no WhatsApp?
              </h2>
              <p className="mx-auto mb-8 max-w-xl text-lg text-navy-100/80">
                Teste a plataforma por {PLATAFORMA.trialDias} dias grátis ou
                fale com a nossa equipe e descubra o poder da automação com IA.
              </p>
              <div className="flex flex-col justify-center gap-3 sm:flex-row">
                <Link
                  href="#planos"
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-3.5 text-base font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
                >
                  Começar teste grátis
                  <ArrowRight className="h-5 w-5" />
                </Link>
                <LeadCtaButton
                  origin="crm-whatsapp-ia"
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/25 px-7 py-3.5 text-base font-semibold text-white transition-colors hover:bg-white/10"
                >
                  Tenho dúvidas, quero falar
                </LeadCtaButton>
              </div>
            </div>
          </Container>
        </Section>
      </main>
      <Footer />
    </>
  );
}
