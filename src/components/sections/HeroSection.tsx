import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { Card, CardContent } from "../../components/ui/Card";
import { Target, Globe, Workflow, Search, ArrowRight } from "lucide-react";
import Link from "next/link";
import { LeadCtaButton } from "../shared/LeadCtaButton";
import { HeroVisual } from "./HeroVisual";
import { EMPRESA } from "@/lib/site";

const pillars = [
  {
    icon: Target,
    title: "Tráfego que gera leads",
    description:
      "Google Ads e Meta Ads focados em contatos qualificados, não em curtidas.",
  },
  {
    icon: Globe,
    title: "Sites e landing pages",
    description:
      "Páginas rápidas e otimizadas para o cliente encontrar, chamar e comprar.",
  },
  {
    icon: Workflow,
    title: "Automação e CRM",
    description:
      "Atendimento organizado, follow-up automático e menos retrabalho no dia a dia.",
  },
  {
    icon: Search,
    title: "Presença local e SEO",
    description:
      "Google Meu Negócio e SEO local para o seu negócio aparecer na sua região.",
  },
];

/**
 * Ilustração 3D do hero. `null` = composição em código (`HeroVisual`). Para
 * usar uma imagem pronta, aponte para o arquivo em `public/`, ex.:
 * `{ src: "/imgs/hero/leadforge-3d.webp", alt: "…" }`.
 */
const HERO_ILUSTRACAO: { src: string; alt: string } | null = null;

export function HeroSection() {
  return (
    // O cabeçalho começa transparente sobre esta seção (HeaderHome): o fundo
    // escuro vai até o topo da página e o `pt-28` dá a folga dele.
    <Section className="relative overflow-hidden bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 pt-28 lg:pt-36">
      {/* malha sutil, apagando nas bordas */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            "linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          maskImage:
            "radial-gradient(ellipse at 60% 40%, black 30%, transparent 75%)",
          WebkitMaskImage:
            "radial-gradient(ellipse at 60% 40%, black 30%, transparent 75%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -left-40 top-20 h-[28rem] w-[28rem] rounded-full bg-cyan-500/10 blur-3xl"
      />

      <Container className="relative z-10">
        {/* Duas colunas só a partir de 1280px: em 1024px o visual invadia o
            texto. Abaixo disso, texto em cima e visual embaixo. */}
        <div className="grid items-center gap-14 xl:grid-cols-[1.05fr_1fr] xl:gap-10">
          <div className="text-center xl:text-left">
            <span className="mb-6 inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-sm font-semibold text-cyan-300">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" />
              Marketing, automação e tecnologia para pequenos negócios
            </span>

            <h1 className="mx-auto mb-6 max-w-3xl text-4xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-5xl lg:text-6xl xl:mx-0 xl:text-[3.4rem]">
              Transformamos presença digital em{" "}
              <span className="bg-gradient-to-r from-orange-400 to-orange-500 bg-clip-text text-transparent">
                oportunidades reais de crescimento
              </span>
            </h1>

            <p className="mx-auto mb-8 max-w-xl text-lg leading-relaxed text-navy-100/80 sm:text-xl xl:mx-0">
              A LeadForge Digital ajuda pequenos negócios de{" "}
              {EMPRESA.endereco.cidade} e região a crescer com estratégia,
              organização e tecnologia — unindo marketing, automação, CRM e
              presença digital em soluções práticas.
            </p>

            <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center xl:justify-start">
              <Link
                href="/servicos"
                className="inline-flex w-full items-center justify-center rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-8 py-3 text-lg font-semibold text-white shadow-lg shadow-orange-500/25 transition-transform hover:scale-[1.03] sm:w-auto"
              >
                Conhecer serviços
                <ArrowRight className="ml-2 h-5 w-5" />
              </Link>
              <LeadCtaButton
                origin="HeroSection"
                className="inline-flex w-full items-center justify-center rounded-lg border border-white/30 px-8 py-3 text-lg font-semibold text-white transition-colors hover:bg-white/10 sm:w-auto"
              >
                Falar com a LeadForge
              </LeadCtaButton>
            </div>

            <p className="mt-5 text-sm text-navy-100/60">
              Base em {EMPRESA.endereco.cidade} ({EMPRESA.endereco.estado}) ·
              atendimento a distância para todo o Brasil
            </p>
          </div>

          <HeroVisual imagem={HERO_ILUSTRACAO} />
        </div>

        <div className="mx-auto mt-20 grid max-w-6xl gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {pillars.map((p) => {
            const Icon = p.icon;
            return (
              <Card
                key={p.title}
                className="border-white/10 bg-white/5 backdrop-blur-xl transition-all duration-300 hover:scale-[1.03] hover:border-cyan-400/40"
              >
                <CardContent className="p-6 text-center">
                  <div className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/20 to-orange-500/20">
                    <Icon className="h-7 w-7 text-cyan-300" />
                  </div>
                  {/* h2, não h3: os pilares vêm logo abaixo do h1 da página e
                      não há h2 entre eles — pular nível quebra a navegação por
                      cabeçalhos do leitor de tela. O tamanho vem das classes,
                      então nada muda visualmente. */}
                  <h2 className="mb-2 text-lg font-bold text-white">
                    {p.title}
                  </h2>
                  <p className="text-sm leading-relaxed text-navy-100/70">
                    {p.description}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}
