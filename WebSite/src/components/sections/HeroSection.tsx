import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Target, Workflow, ArrowRight, TrendingUp } from "lucide-react";
import Link from "next/link";
import { HeroVisual } from "./HeroVisual";
import { EMPRESA } from "@backend/lib/site";

/** Benefícios na base do hero — o que o cliente ganha, sem número inventado. */
const beneficios = [
  { icon: Target, texto: "Mais leads qualificados" },
  { icon: Workflow, texto: "Processos automatizados" },
  { icon: TrendingUp, texto: "Mais vendas e crescimento" },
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
    <Section className="relative overflow-hidden bg-gradient-to-br from-navy-950 via-[#0b1a3a] to-navy-900 pt-28 lg:pt-36">
      {/* malha sutil, apagando nas bordas */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            "linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          maskImage:
            "radial-gradient(ellipse at 65% 35%, black 25%, transparent 72%)",
          WebkitMaskImage:
            "radial-gradient(ellipse at 65% 35%, black 25%, transparent 72%)",
        }}
      />
      {/* luz de palco atrás do visual + brilhos nas bordas */}
      <div
        aria-hidden
        className="pointer-events-none absolute right-[-10%] top-0 h-[38rem] w-[38rem] rounded-full bg-[radial-gradient(circle,rgba(34,211,238,0.16),transparent_65%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -left-40 top-24 h-[28rem] w-[28rem] rounded-full bg-cyan-500/10 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute bottom-0 left-1/3 h-64 w-[36rem] rounded-full bg-orange-500/10 blur-3xl"
      />

      <Container className="relative z-10">
        {/* Duas colunas só a partir de 1280px: em 1024px o visual invadia o
            texto. Abaixo disso, texto em cima e visual embaixo. */}
        <div className="grid items-center gap-14 xl:grid-cols-[1fr_1.05fr] xl:gap-12">
          <div className="text-center xl:text-left">
            <span className="mb-6 inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-sm font-semibold text-cyan-300 shadow-[0_0_24px_-6px_rgba(34,211,238,0.5)]">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" />
              Marketing, automação e tecnologia
            </span>

            {/* Sem animação de entrada: o H1 é o maior elemento da primeira
                dobra — aparecer depois atrasaria o carregamento percebido. */}
            <h1 className="mx-auto mb-6 max-w-3xl text-4xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-5xl xl:mx-0 xl:text-[3.15rem]">
              Seu pequeno negócio pode crescer com mais estratégia,{" "}
              <span className="bg-gradient-to-r from-cyan-300 via-orange-300 to-orange-500 bg-clip-text text-transparent">
                presença digital e automação
              </span>
            </h1>

            <p className="mx-auto mb-8 max-w-xl text-lg leading-relaxed text-navy-100/80 sm:text-xl xl:mx-0">
              Na LeadForge Digital, unimos marketing, tecnologia, CRM e
              automação para ajudar pequenos negócios de{" "}
              {EMPRESA.endereco.cidade} e de todo o Brasil a atrair mais
              contatos, organizar o atendimento e crescer com mais eficiência.
            </p>

            <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center xl:justify-start">
              <Link
                href="/servicos"
                className="group inline-flex w-full items-center justify-center rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-8 py-3 text-lg font-semibold text-white shadow-lg shadow-orange-500/30 transition-all hover:scale-[1.03] hover:shadow-orange-500/50 sm:w-auto"
              >
                Conhecer serviços
                <ArrowRight className="ml-2 h-5 w-5 transition-transform group-hover:translate-x-1" />
              </Link>
              <Link
                href="/diagnostico"
                className="inline-flex w-full items-center justify-center rounded-lg border border-white/25 bg-white/[0.04] px-8 py-3 text-lg font-semibold text-white backdrop-blur-sm transition-colors hover:border-cyan-300/60 hover:bg-white/10 sm:w-auto"
              >
                Solicitar diagnóstico
              </Link>
            </div>

            <ul
              className="animate-fade-in-up mx-auto mt-10 grid w-fit max-w-xl gap-3 border-t border-white/10 pt-6 sm:w-auto sm:grid-cols-3 xl:mx-0"
              style={{ animationDelay: "250ms" }}
            >
              {beneficios.map(({ icon: Icon, texto }) => (
                <li
                  key={texto}
                  className="flex items-center justify-start gap-2.5 text-sm font-medium text-navy-100/85 sm:justify-center xl:justify-start"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-400/25 bg-cyan-400/10 text-cyan-300">
                    <Icon className="h-4 w-4" />
                  </span>
                  {texto}
                </li>
              ))}
            </ul>
          </div>

          <HeroVisual imagem={HERO_ILUSTRACAO} />
        </div>
        {/* Os 4 pilares de serviço que ficavam aqui viraram a seção própria
            logo abaixo (`ServicosSection`), com os 6 serviços. */}
      </Container>
    </Section>
  );
}
