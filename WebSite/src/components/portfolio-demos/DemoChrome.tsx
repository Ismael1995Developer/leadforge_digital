import { ArrowLeft, ArrowRight, Sparkles } from "lucide-react";
import { LeadCtaButton } from "@website/components/shared/LeadCtaButton";
import type { DemoLandingPage } from "@website/content/demoLandingPages";
import { SectionLink } from "../shared/SectionLink";

/**
 * Faixa do topo de toda página demonstrativa. A página a mantém fixa junto do
 * próprio cabeçalho: a empresa exibida é fictícia e o visitante não pode
 * confundi-la com um cliente real da LeadForge.
 */
export function DemoBar({ demo }: { demo: DemoLandingPage }) {
  return (
    <div className="border-b border-white/10 bg-navy-950 text-white">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2 text-xs sm:px-6 sm:text-sm">
        <SectionLink
          href="/portfolio"
          section="cases"
          className="inline-flex shrink-0 items-center gap-1.5 text-white/70 transition-colors hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          <span className="hidden sm:inline">Portfólio</span>
        </SectionLink>
        <p className="min-w-0 truncate text-center text-white/80">
          <span className="font-semibold text-orange-400">
            Página demonstrativa
          </span>
          <span className="hidden md:inline">
            {" "}
            · empresa fictícia criada pela LeadForge Digital
          </span>
        </p>
        <LeadCtaButton
          origin={`DemoLanding:${demo.slug}:barra`}
          className="shrink-0 rounded-full bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-1 font-semibold text-white transition-transform hover:scale-[1.03]"
        >
          Quero uma assim
        </LeadCtaButton>
      </div>
    </div>
  );
}

/** Aviso usado no lugar de ações reais (WhatsApp, agenda) da empresa fictícia. */
export function DemoActionNote({ className = "" }: { className?: string }) {
  return (
    <p className={`text-xs opacity-70 ${className}`}>
      Demonstração: na página real, este botão abre o WhatsApp da empresa.
    </p>
  );
}

export function DemoLeadForgeCta({ demo }: { demo: DemoLandingPage }) {
  return (
    <section
      id="leadforge"
      className="bg-gradient-hero px-4 py-20 text-center text-white sm:px-6"
    >
      <div className="mx-auto max-w-3xl">
        <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-1.5 text-sm font-semibold text-cyan-300">
          <Sparkles className="h-4 w-4" />
          Demonstração LeadForge Digital
        </span>
        <h2 className="mt-6 text-3xl font-extrabold leading-tight sm:text-4xl">
          Quer uma landing page assim para o seu negócio?
        </h2>
        <p className="mx-auto mt-4 max-w-2xl text-lg text-navy-100/85">
          A {demo.empresa} é uma empresa fictícia. A estrutura é a mesma que
          entregamos: apresentação clara, serviços, prova social e o caminho
          mais curto até o agendamento.
        </p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <LeadCtaButton
            origin={`DemoLanding:${demo.slug}:rodape`}
            className="inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-orange-500 to-orange-400 px-6 py-3 font-bold text-white shadow-lg shadow-orange-500/25 transition-transform hover:scale-[1.03]"
          >
            Quero uma página assim
            <ArrowRight className="ml-2 h-5 w-5" />
          </LeadCtaButton>
          <SectionLink
            href="/portfolio"
            section="cases"
            className="inline-flex items-center justify-center rounded-xl border border-white/25 px-6 py-3 font-semibold text-white transition-colors hover:bg-white/10"
          >
            Ver o portfólio
          </SectionLink>
        </div>
      </div>
    </section>
  );
}
