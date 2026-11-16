import type { Metadata } from "next";
import Link from "next/link";
import {
  Accessibility,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Compass,
  Globe,
  GraduationCap,
  HeartHandshake,
  Lightbulb,
  Megaphone,
  MessageCircle,
  ShieldCheck,
  Sprout,
  Target,
  TrendingUp,
  Workflow,
  Zap,
} from "lucide-react";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { LeadCtaButton } from "@website/components/shared/LeadCtaButton";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { ScrollReveal } from "@frontend/components/ui/ScrollReveal";
import {
  EMPRESA,
  SCHEMA_IDS,
  absoluteUrl,
  tituloDaPagina,
} from "@backend/lib/site";

const PAGE_PATH = "/sobre";

const DESCRICAO =
  "Conheça a LeadForge Digital: missão, visão e valores de quem une marketing digital, CRM e automação comercial para o crescimento de pequenas empresas.";

export const metadata: Metadata = {
  // A marca é anexada pelo template do layout raiz quando cabe — não repetir aqui.
  title: tituloDaPagina(
    "Sobre nós: tecnologia e marketing para pequenos negócios",
  ),
  description: DESCRICAO,
  alternates: { canonical: PAGE_PATH },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: EMPRESA.nome,
    url: PAGE_PATH,
    title: "Sobre a LeadForge Digital",
    description: DESCRICAO,
    images: ["/og-image.jpg"],
  },
};

/**
 * Só aponta para a organização sitewide (`organizacaoSchema`, no layout) —
 * nenhum dado institucional novo: histórico, números, clientes e prêmios
 * ficam de fora até existirem de verdade.
 */
const sobreSchema = {
  "@context": "https://schema.org",
  "@type": "AboutPage",
  "@id": `${absoluteUrl(PAGE_PATH)}#pagina`,
  url: absoluteUrl(PAGE_PATH),
  name: "Sobre a LeadForge Digital",
  description: DESCRICAO,
  inLanguage: "pt-BR",
  isPartOf: { "@id": SCHEMA_IDS.site },
  about: { "@id": SCHEMA_IDS.organizacao },
};

const CONEXOES = [
  "Presença digital",
  "Captação de clientes",
  "Relacionamento",
  "Organização comercial",
  "Tecnologia",
];

const VALORES = [
  { icon: ShieldCheck, titulo: "Transparência e ética nas relações" },
  { icon: Lightbulb, titulo: "Inovação com propósito" },
  { icon: HeartHandshake, titulo: "Compromisso com o cliente" },
  { icon: Accessibility, titulo: "Acessibilidade tecnológica" },
  { icon: Zap, titulo: "Simplicidade e eficiência" },
  { icon: GraduationCap, titulo: "Aprendizado e melhoria contínua" },
  { icon: Sprout, titulo: "Crescimento sustentável" },
];

const PILARES = [
  {
    icon: Globe,
    titulo: "Presença digital",
    texto: "Sites, identidade e visibilidade online.",
  },
  {
    icon: Megaphone,
    titulo: "Atração de clientes",
    texto: "Google Ads, Meta Ads e SEO local.",
  },
  {
    icon: MessageCircle,
    titulo: "Relacionamento",
    texto: "WhatsApp, CRM e acompanhamento comercial.",
  },
  {
    icon: Workflow,
    titulo: "Automação",
    texto: "Menos tarefas repetitivas e mais produtividade.",
  },
  {
    icon: BarChart3,
    titulo: "Inteligência de dados",
    texto: "Indicadores para apoiar decisões.",
  },
  {
    icon: TrendingUp,
    titulo: "Crescimento contínuo",
    texto: "Acompanhamento e evolução estratégica.",
  },
];

const OBJETIVOS = [
  "Profissionalizar a presença digital",
  "Melhorar o atendimento",
  "Organizar as oportunidades comerciais",
  "Usar tecnologia de forma prática e proporcional à realidade de cada negócio",
];

export default function SobrePage() {
  return (
    <>
      <HeaderHome />
      <main>
        {/* Hero */}
        <Section className="relative overflow-hidden bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 pt-28 lg:pt-36">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-[0.07]"
            style={{
              backgroundImage:
                "linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)",
              backgroundSize: "48px 48px",
              maskImage:
                "radial-gradient(ellipse at 30% 40%, black 30%, transparent 75%)",
              WebkitMaskImage:
                "radial-gradient(ellipse at 30% 40%, black 30%, transparent 75%)",
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -right-32 -top-20 h-[26rem] w-[26rem] rounded-full bg-cyan-500/15 blur-3xl"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-24 left-1/3 h-72 w-72 rounded-full bg-orange-500/10 blur-3xl"
          />
          <Container className="relative z-10 space-y-6">
            <Breadcrumbs
              className="text-navy-100/80"
              trilha={[
                { nome: "Início", path: "/" },
                { nome: "Sobre", path: PAGE_PATH },
              ]}
            />
            <span className="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-sm font-semibold text-cyan-300">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" />
              Muito além de uma agência digital
            </span>
            <h1 className="max-w-4xl text-4xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-5xl lg:text-6xl">
              Tecnologia, estratégia e oportunidades para{" "}
              <span className="bg-gradient-to-r from-orange-400 to-orange-500 bg-clip-text text-transparent">
                quem quer crescer.
              </span>
            </h1>
            <p className="max-w-3xl text-lg leading-relaxed text-navy-100/85 sm:text-xl">
              A LeadForge Digital conecta marketing, tecnologia e automação para
              tornar o crescimento digital mais acessível, organizado e
              sustentável para pequenos negócios.
            </p>
            <p className="text-sm text-navy-100/60">
              Base em {EMPRESA.endereco.cidade} ({EMPRESA.endereco.estado}) ·
              atendimento personalizado para todo o Brasil
            </p>
          </Container>
        </Section>

        {/* Quem somos */}
        <Section>
          <Container>
            <ScrollReveal className="grid items-center gap-12 lg:grid-cols-[1.2fr_1fr]">
              <div className="space-y-5">
                <h2 className="text-3xl font-bold text-navy-900 sm:text-4xl">
                  Quem somos
                </h2>
                <p className="text-lg leading-relaxed text-navy-800/80">
                  A LeadForge Digital nasceu com o propósito de ajudar pequenos
                  empreendedores, profissionais autônomos e empresas locais a
                  aproveitarem melhor as oportunidades do ambiente digital.
                </p>
                <p className="text-lg leading-relaxed text-navy-800/80">
                  Nossa proposta vai além de criar sites ou anúncios: buscamos
                  conectar presença digital, captação de clientes,
                  relacionamento, organização comercial e tecnologia — o
                  marketing digital para pequenas empresas funcionando como um
                  processo só.
                </p>
              </div>
              <div className="rounded-2xl border border-navy-900/10 bg-gradient-to-br from-navy-950 to-navy-900 p-7 shadow-xl">
                <p className="mb-5 text-sm font-semibold uppercase tracking-wider text-cyan-300">
                  O que conectamos
                </p>
                <ul className="space-y-3">
                  {CONEXOES.map((item, i) => (
                    <li key={item} className="flex items-center gap-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-sm font-bold text-orange-300">
                        {i + 1}
                      </span>
                      <span className="text-base font-medium text-white">
                        {item}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </ScrollReveal>
          </Container>
        </Section>

        {/* Missão e visão */}
        <Section background="muted">
          <Container>
            <ScrollReveal className="grid gap-6 md:grid-cols-2">
              <article className="rounded-2xl border border-navy-900/10 bg-white p-8 shadow-sm">
                <div className="mb-5 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-cyan-400 text-white shadow-md">
                  <Target className="h-6 w-6" />
                </div>
                <h2 className="mb-3 text-2xl font-bold text-navy-900">
                  Missão
                </h2>
                <p className="text-lg leading-relaxed text-navy-800/80">
                  Democratizar o acesso a soluções de marketing digital,
                  tecnologia e automação, ajudando pequenos negócios a
                  conquistar visibilidade, melhorar seus processos e desenvolver
                  oportunidades reais de crescimento.
                </p>
              </article>
              <article className="rounded-2xl border border-navy-900/10 bg-white p-8 shadow-sm">
                <div className="mb-5 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-orange-400 text-white shadow-md">
                  <Compass className="h-6 w-6" />
                </div>
                <h2 className="mb-3 text-2xl font-bold text-navy-900">Visão</h2>
                <p className="text-lg leading-relaxed text-navy-800/80">
                  Ser reconhecida como uma parceira estratégica de referência
                  para pequenos negócios, tornando a transformação digital mais
                  simples, acessível e orientada a resultados sustentáveis.
                </p>
              </article>
            </ScrollReveal>
          </Container>
        </Section>

        {/* Valores */}
        <Section>
          <Container>
            <ScrollReveal>
              <div className="mx-auto mb-12 max-w-2xl text-center">
                <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                  Nossos valores
                </h2>
                <p className="text-lg text-navy-800/70">
                  O que orienta cada projeto, cada conversa e cada entrega.
                </p>
              </div>
              <ul className="flex flex-wrap justify-center gap-4">
                {VALORES.map(({ icon: Icon, titulo }) => (
                  <li
                    key={titulo}
                    className="flex w-full items-center gap-4 rounded-xl border border-navy-900/10 bg-white p-5 shadow-sm transition-all duration-300 hover:-translate-y-0.5 hover:border-cyan-400/50 hover:shadow-md sm:w-[calc(50%-0.5rem)] lg:w-[calc(25%-0.75rem)]"
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-cyan-50 text-cyan-700">
                      <Icon className="h-5 w-5" />
                    </span>
                    <h3 className="text-base font-semibold leading-snug text-navy-900">
                      {titulo}
                    </h3>
                  </li>
                ))}
              </ul>
            </ScrollReveal>
          </Container>
        </Section>

        {/* Propósito */}
        <Section className="relative overflow-hidden bg-gradient-to-r from-navy-950 to-navy-900">
          <div
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-500/10 blur-3xl"
          />
          <Container className="relative z-10">
            <ScrollReveal className="mx-auto max-w-3xl text-center">
              <h2 className="mb-6 text-sm font-semibold uppercase tracking-wider text-cyan-300">
                Nosso propósito
              </h2>
              <p className="text-2xl font-bold leading-snug text-white sm:text-3xl">
                Acreditamos que a tecnologia não deve ser exclusividade de
                grandes empresas.
              </p>
              <p className="mt-5 text-lg leading-relaxed text-navy-100/80">
                Pequenos empreendedores também merecem ferramentas, estratégias
                e oportunidades para competir no mercado digital.
              </p>
            </ScrollReveal>
          </Container>
        </Section>

        {/* Como ajudamos */}
        <Section background="muted">
          <Container>
            <ScrollReveal>
              <div className="mx-auto mb-12 max-w-2xl text-center">
                <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
                  Como ajudamos pequenos negócios
                </h2>
                <p className="text-lg text-navy-800/70">
                  Seis frentes que se conectam: da presença digital à automação
                  comercial e ao crescimento contínuo.
                </p>
              </div>
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {PILARES.map(({ icon: Icon, titulo, texto }, i) => (
                  <article
                    key={titulo}
                    className="group relative overflow-hidden rounded-2xl border border-navy-900/10 bg-white p-7 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:border-cyan-400/50 hover:shadow-lg"
                  >
                    <span
                      aria-hidden
                      className="absolute right-5 top-4 text-5xl font-extrabold text-navy-900/[0.05]"
                    >
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div className="mb-5 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-navy-900 to-navy-800 text-cyan-300 transition-transform duration-300 group-hover:scale-105">
                      <Icon className="h-6 w-6" />
                    </div>
                    <h3 className="mb-2 text-xl font-bold text-navy-900">
                      {titulo}
                    </h3>
                    <p className="leading-relaxed text-navy-800/75">{texto}</p>
                  </article>
                ))}
              </div>
              <div className="mt-10 text-center">
                <Link
                  href="/servicos"
                  className="inline-flex items-center gap-2 font-semibold text-cyan-700 underline-offset-4 hover:underline"
                >
                  Conhecer os serviços
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </ScrollReveal>
          </Container>
        </Section>

        {/* Objetivos */}
        <Section>
          <Container>
            <ScrollReveal className="grid items-center gap-10 lg:grid-cols-2">
              <div className="space-y-4">
                <h2 className="text-3xl font-bold text-navy-900 sm:text-4xl">
                  Nossos objetivos
                </h2>
                <p className="text-lg leading-relaxed text-navy-800/80">
                  Ajudar pequenos negócios a dar o próximo passo no crescimento
                  digital, com CRM, automação e presença digital do tamanho
                  certo para cada realidade.
                </p>
              </div>
              <ul className="space-y-4">
                {OBJETIVOS.map((objetivo) => (
                  <li
                    key={objetivo}
                    className="flex items-start gap-3 rounded-xl border border-navy-900/10 bg-[#F4F7FB] p-4"
                  >
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-orange-500" />
                    <span className="text-base font-medium text-navy-900">
                      {objetivo}
                    </span>
                  </li>
                ))}
              </ul>
            </ScrollReveal>
          </Container>
        </Section>

        {/* Chamada final */}
        <Section className="relative overflow-hidden bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800">
          <div
            aria-hidden
            className="pointer-events-none absolute -left-20 bottom-0 h-72 w-72 rounded-full bg-orange-500/15 blur-3xl"
          />
          <Container className="relative z-10">
            <ScrollReveal className="mx-auto max-w-3xl text-center">
              <h2 className="mb-5 text-3xl font-extrabold leading-tight text-white sm:text-4xl">
                Seu negócio pode crescer com mais estratégia e menos
                complicação.
              </h2>
              <p className="mb-8 text-lg leading-relaxed text-navy-100/80">
                Cada empresa tem sua história, seus desafios e suas
                oportunidades. Queremos entender a sua realidade e construir,
                juntos, o próximo passo da sua presença digital.
              </p>
              <LeadCtaButton
                origin="Sobre"
                className="inline-flex items-center justify-center rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-8 py-3 text-lg font-semibold text-white shadow-lg shadow-orange-500/25 transition-transform hover:scale-[1.03]"
              >
                Converse com a LeadForge Digital
                <ArrowRight className="ml-2 h-5 w-5" />
              </LeadCtaButton>
            </ScrollReveal>
          </Container>
        </Section>
      </main>
      <Footer />
      <WhatsAppFloat />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(sobreSchema) }}
      />
    </>
  );
}
