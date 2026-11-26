"use client";

import { useEffect, useState } from "react";
import { NotaOfertaFlow } from "./NotaOfertaFlow";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { ScrollReveal } from "@frontend/components/ui/ScrollReveal";
import { PlanosPricing } from "./PlanosPricing";
import { PlataformaFAQ } from "./PlataformaFAQ";
import { ArteWhatsApp } from "./ArteWhatsApp";
import { PlataformaPixelEvents } from "./PlataformaPixelEvents";
import { ProvaSocial, type ProvaSocialPublic } from "./ProvaSocial";
import { ComparativoPreco } from "./ComparativoPreco";
import { VideoDemo } from "./VideoDemo";
import { PerguntasQueTravam } from "./PerguntasQueTravam";
import { StickyMobileCta } from "./StickyMobileCta";
import { SelosConfianca } from "./SelosConfianca";
import { WhatsAppOficial } from "./WhatsAppOficial";
import { WhatsAppCoexistencia } from "./WhatsAppCoexistencia";
import { EcossistemaMetaAds } from "./EcossistemaMetaAds";
import { PlataformaEmAcao } from "./PlataformaEmAcao";
import { AntesDepoisPlataforma } from "./AntesDepoisPlataforma";
import { LeadCtaButton } from "../shared/LeadCtaButton";
import { MetaContactLink } from "../shared/MetaContactLink";
import { SectionLink } from "../shared/SectionLink";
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
  Megaphone,
} from "lucide-react";
import {
  PLATAFORMA,
  RECURSOS,
  FAQ_PLATAFORMA,
  type Recurso,
} from "../../content/plataforma";
import type { PublicClientLogoDTO } from "@backend/lib/clientLogos/types";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";
import { AREA_ATENDIDA, EMPRESA } from "@backend/lib/site";

/**
 * Substitui a resposta estática de "Quanto custa a plataforma?" por uma
 * calculada a partir dos Combos Site ativos — nunca deixar um preço antigo
 * (R$60/R$120/R$132) sobreviver no HTML depois de um pacote mudar de valor
 * no painel. `null` quando não há pacote com preço publicado: mantém a
 * pergunta na lista, mas com resposta genérica (nunca "R$0" ou omitir a
 * pergunta do FAQPage Schema.org).
 */
function buildPlatformFaq(
  sitePackages: PublicSitePackageDTO[],
): { question: string; answer: string }[] {
  const priced = sitePackages
    .filter((pkg) => pkg.price != null)
    .sort((a, b) => (a.price as number) - (b.price as number));

  const priceAnswer =
    priced.length === 0
      ? "Entre em contato pelo WhatsApp para receber os valores atualizados dos planos."
      : (() => {
          const perUser = priced[0].pricePerUser;
          const base =
            perUser != null
              ? `O valor base é de R$${perUser} por usuário ao mês. `
              : "";
          const list = priced
            .map((pkg) => `o ${pkg.name} começa em R$${pkg.price}/mês`)
            .join(", ");
          return `${base}Cada plano adiciona módulos: ${list} — valores para 1 usuário.`;
        })();

  return FAQ_PLATAFORMA.map((faq) =>
    faq.question === "Quanto custa a plataforma?"
      ? { ...faq, answer: priceAnswer }
      : faq,
  );
}

/**
 * URL/path canônicos da LP — usados no JSON-LD independentemente da rota que
 * renderiza este corpo (a variante /crm-whatsapp-ia-lp é noindex e reaproveita
 * este mesmo componente, mas os dados estruturados sempre apontam para a
 * página indexável).
 */
const BASE_URL = "https://leadforgedigital.com.br";
const PAGE_PATH = "/crm-whatsapp-ia";

const ICONS: Record<Recurso["icon"], React.ElementType> = {
  radar: Radar,
  workflow: Workflow,
  bot: Bot,
  filetext: FileText,
  barchart: BarChart3,
  messages: MessagesSquare,
  users: MessagesSquare,
  zap: Zap,
  shield: ShieldCheck,
  megaphone: Megaphone,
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

interface CrmWhatsappIaBodyProps {
  /** origin do LeadCtaButton — diferencia leads vindos da LP de tráfego pago. */
  ctaOrigin?: string;
  /**
   * Mostra o esclarecimento de que o LeadForge Flow SaaS é outro produto, com
   * link. Só a página indexável liga; a LP de anúncio não tem links de saída.
   */
  notaFlow?: boolean;
}

/**
 * Corpo completo da LP de WhatsApp+IA (hero até CTA final), sem header/footer
 * — compartilhado entre `/crm-whatsapp-ia` (indexável) e `/crm-whatsapp-ia-lp`
 * (variante noindex para tráfego pago, ver Tarefa 6).
 */
export function CrmWhatsappIaBody({
  ctaOrigin = "crm-whatsapp-ia",
  notaFlow = false,
}: CrmWhatsappIaBodyProps) {
  const [sitePackages, setSitePackages] = useState<PublicSitePackageDTO[]>([]);
  const [videoDemo, setVideoDemo] = useState({
    videoDemoUrl: "",
    videoDemoTitle: "",
  });
  const [platformVideos, setPlatformVideos] = useState({
    videoFunilUrl: "",
    videoTarefasUrl: "",
  });
  const [stats, setStats] = useState<ProvaSocialPublic | null>(null);
  const [logos, setLogos] = useState<PublicClientLogoDTO[]>([]);

  useEffect(() => {
    let cancel = false;
    void fetch("/api/public/site?view=whatsapp")
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (cancel || !body) return;
        if (Array.isArray(body.packages)) setSitePackages(body.packages);
        if (body.videoDemo) setVideoDemo(body.videoDemo);
        if (body.platformVideos) setPlatformVideos(body.platformVideos);
        if (body.stats) setStats(body.stats);
        if (Array.isArray(body.logos)) setLogos(body.logos);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, []);

  // Menor preço resolvido entre os pacotes ativos desta página — única fonte
  // do "a partir de R$ X" em <ComparativoPreco />, nunca um valor fixo (ver
  // comentário no componente).
  const activePrices = sitePackages
    .map((pkg) => pkg.price)
    .filter((price): price is number => price != null);
  const lowestPrice = activePrices.length ? Math.min(...activePrices) : null;
  const faqItems = buildPlatformFaq(sitePackages);

  // JSON-LD: produto de software + ofertas (planos) — SEO/GEO/IAO.
  const softwareSchema = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: PLATAFORMA.nomeCompleto,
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
    areaServed: [
      { "@type": "City", name: AREA_ATENDIDA.cidade },
      { "@type": "State", name: AREA_ATENDIDA.estado },
      { "@type": "Country", name: AREA_ATENDIDA.pais },
    ],
    geo: {
      "@type": "GeoCoordinates",
      latitude: EMPRESA.geo.latitude,
      longitude: EMPRESA.geo.longitude,
    },
    offers: sitePackages
      .filter((pkg) => pkg.price != null)
      .map((pkg) => ({
        "@type": "Offer",
        name: pkg.name,
        price: (pkg.price as number).toFixed(2),
        priceCurrency: "BRL",
        url: `${BASE_URL}${PAGE_PATH}#planos`,
        description: pkg.shortDescription ?? undefined,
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

      <PlataformaPixelEvents sitePackages={sitePackages} />
      <StickyMobileCta />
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
                  <span className="text-green-400">{PLATAFORMA.nome}</span> —
                  LeadForge Digital: atenda no WhatsApp Oficial, com IA, e venda
                  mais sem perder o controle do atendimento
                </h1>

                <p className="mb-7 text-lg leading-relaxed text-navy-100/80">
                  O {PLATAFORMA.nome} é a oferta da LeadForge Digital para
                  atendimento. Centralize o WhatsApp, automatize atendimentos
                  com IA, organize seus leads no CRM e conecte suas conversões
                  às campanhas da Meta em uma única operação.
                </p>

                <div className="flex flex-col gap-3 sm:flex-row">
                  <SectionLink
                    section="planos"
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-3.5 text-base font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
                  >
                    Testar {PLATAFORMA.trialDias} dias grátis
                    <ArrowRight className="h-5 w-5" />
                  </SectionLink>
                  <SectionLink
                    section="ecossistema"
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-green-400/40 px-7 py-3.5 text-base font-semibold text-green-300 transition-colors hover:bg-green-500/10"
                  >
                    Ver como funciona
                  </SectionLink>
                </div>

                <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
                  <VideoDemo
                    videoDemoUrl={videoDemo.videoDemoUrl}
                    videoDemoTitle={videoDemo.videoDemoTitle}
                  />
                  <MetaContactLink
                    source="crm_whatsapp_hero"
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-navy-100/70 transition-colors hover:text-white"
                  >
                    <MessageCircle className="h-4 w-4 text-green-400" />
                    Falar com um especialista
                  </MetaContactLink>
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

              {/* Arte da plataforma (placeholder até a arte ser definida) */}
              <ArteWhatsApp />
            </div>
          </Container>
        </Section>

        {notaFlow && <NotaOfertaFlow />}

        {/* PROVA SOCIAL (overflow-x-clip: sem rolagem horizontal da página em 768 px) */}
        <Section background="default" className="overflow-x-clip">
          <ScrollReveal>
            <Container>
              <div className="mb-12 text-center">
                <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                  Resultados que já entregamos
                </h2>
                <p className="mx-auto max-w-2xl text-lg text-gray-600">
                  Indicadores da plataforma e prova de execução da LeadForge
                  Digital.
                </p>
              </div>
              <ProvaSocial stats={stats} logos={logos} />
            </Container>
          </ScrollReveal>
        </Section>

        {/* WHATSAPP OFICIAL */}
        <Section background="default">
          <ScrollReveal>
            <Container>
              <WhatsAppOficial />
            </Container>
          </ScrollReveal>
        </Section>

        {/* COEXISTÊNCIA */}
        <Section background="navy" className="relative overflow-hidden">
          <div className="pointer-events-none absolute -right-32 top-1/3 h-96 w-96 rounded-full bg-green-500/10 blur-3xl" />
          <ScrollReveal>
            <Container className="relative z-10">
              <WhatsAppCoexistencia />
            </Container>
          </ScrollReveal>
        </Section>

        {/* RECURSOS / BENEFÍCIOS */}
        <Section background="muted">
          <ScrollReveal>
            <Container>
              <div className="mb-14 text-center">
                <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                  Tudo integrado para vender mais pelo WhatsApp
                </h2>
                <p className="mx-auto max-w-2xl text-lg text-gray-600">
                  WhatsApp, inteligência artificial e CRM trabalhando juntos
                  para otimizar seu atendimento e aumentar suas conversões.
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
          </ScrollReveal>
        </Section>

        {/* COMO FUNCIONA */}
        <Section background="default">
          <ScrollReveal>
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
          </ScrollReveal>
        </Section>

        {/* ANTES E DEPOIS */}
        <Section background="muted">
          <ScrollReveal>
            <Container>
              <div className="mb-10 text-center">
                <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                  O mesmo WhatsApp. Outra operação de vendas.
                </h2>
                <p className="mx-auto max-w-2xl text-lg text-gray-600">
                  Nada muda pro seu cliente — tudo muda na sua operação.
                </p>
              </div>
              <AntesDepoisPlataforma />
            </Container>
          </ScrollReveal>
        </Section>

        {/* PLATAFORMA EM AÇÃO — demonstrações reais */}
        <Section background="default">
          <ScrollReveal>
            <Container>
              <PlataformaEmAcao
                videoFunilUrl={platformVideos.videoFunilUrl}
                videoTarefasUrl={platformVideos.videoTarefasUrl}
              />
            </Container>
          </ScrollReveal>
        </Section>

        {/* ECOSSISTEMA META ADS -> WHATSAPP -> IA -> CRM -> VENDA */}
        <Section
          background="navy"
          id="ecossistema"
          className="relative overflow-hidden"
        >
          <div className="pointer-events-none absolute -left-32 top-0 h-96 w-96 rounded-full bg-orange-500/10 blur-3xl" />
          <div className="pointer-events-none absolute -right-32 bottom-0 h-96 w-96 rounded-full bg-cyan-500/10 blur-3xl" />
          <ScrollReveal>
            <Container className="relative z-10">
              <EcossistemaMetaAds />
            </Container>
          </ScrollReveal>
        </Section>

        {/* COMPARAÇÃO DE PREÇO */}
        <Section background="default">
          <ScrollReveal>
            <Container>
              <ComparativoPreco lowestPrice={lowestPrice} />
            </Container>
          </ScrollReveal>
        </Section>

        {/* PLANOS */}
        <Section background="muted" id="planos">
          <ScrollReveal>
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

              <PlanosPricing sitePackages={sitePackages} />

              <p className="mx-auto mt-8 max-w-2xl text-center text-sm text-gray-500">
                Consulte nos planos os valores e as condições de contratação.
              </p>
            </Container>
          </ScrollReveal>
        </Section>

        {/* GARANTIAS / DIFERENCIAIS RÁPIDOS */}
        <Section background="navy">
          <ScrollReveal>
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
          </ScrollReveal>
        </Section>

        {/* PERGUNTAS QUE TRAVAM A DECISÃO */}
        <Section background="muted">
          <ScrollReveal>
            <Container>
              <div className="mb-12 text-center">
                <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                  Perguntas que travam a decisão
                </h2>
                <p className="mx-auto max-w-2xl text-lg text-gray-600">
                  As dúvidas mais comuns antes de começar, respondidas direto ao
                  ponto.
                </p>
              </div>
              <PerguntasQueTravam />
            </Container>
          </ScrollReveal>
        </Section>

        {/* FAQ */}
        <Section background="default">
          <ScrollReveal>
            <Container>
              <div className="mb-12 text-center">
                <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                  Perguntas frequentes
                </h2>
                <p className="mx-auto max-w-2xl text-lg text-gray-600">
                  Tudo o que você precisa saber sobre a plataforma de WhatsApp
                  com IA e CRM.
                </p>
              </div>
              <PlataformaFAQ items={faqItems} />
            </Container>
          </ScrollReveal>
        </Section>

        {/* CTA FINAL */}
        <Section background="muted">
          <ScrollReveal>
            <Container>
              <div className="mx-auto max-w-3xl rounded-3xl bg-gradient-to-br from-navy-900 to-navy-950 p-10 text-center shadow-xl">
                <h2 className="mb-4 text-3xl font-bold text-white sm:text-4xl">
                  Pronto para parar de perder vendas no WhatsApp?
                </h2>
                <p className="mx-auto mb-8 max-w-xl text-lg text-navy-100/80">
                  Teste a plataforma por {PLATAFORMA.trialDias} dias grátis ou
                  fale com a nossa equipe e descubra o poder da automação com
                  IA.
                </p>
                <div className="flex flex-col justify-center gap-3 sm:flex-row">
                  <SectionLink
                    section="planos"
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-3.5 text-base font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
                  >
                    Começar teste grátis
                    <ArrowRight className="h-5 w-5" />
                  </SectionLink>
                  <LeadCtaButton
                    origin={ctaOrigin}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/25 px-7 py-3.5 text-base font-semibold text-white transition-colors hover:bg-white/10"
                  >
                    Tenho dúvidas, quero falar
                  </LeadCtaButton>
                </div>
                <SelosConfianca />
              </div>
            </Container>
          </ScrollReveal>
        </Section>
      </main>
    </>
  );
}
