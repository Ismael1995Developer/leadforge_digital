import { CheckCircle2, ArrowRight, ChevronDown } from "lucide-react";
import { Container } from "@website/components/ui/Container";
import { LeadCtaButton } from "@website/components/shared/LeadCtaButton";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { SectionLink } from "@website/components/shared/SectionLink";
import { FLOW_BREADCRUMB, FLOW_HERO } from "@website/content/leadforge-flow";
import { BrandLogo } from "@website/components/shared/BrandLogo";
import { ProductAccessLinks } from "@website/components/shared/ProductAccessLinks";
import { painelUrl } from "@website/utils/painel-url";
import { FlowPreview } from "./FlowPreview";

/** Único H1 da página. Proposta de valor, CTA de demonstração e a prévia. */
export function FlowHero({ comOferta = false }: { comOferta?: boolean }) {
  return (
    <section
      aria-labelledby="flow-titulo"
      className="relative overflow-hidden bg-navy-950 pb-16 pt-28 text-white sm:pb-20 sm:pt-32 lg:pb-24"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_30rem_at_85%_-10%,rgba(0,184,217,0.22),transparent),radial-gradient(40rem_28rem_at_-5%_100%,rgba(255,122,26,0.14),transparent)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.06] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:44px_44px]"
      />
      <Container className="relative z-10">
        <Breadcrumbs
          trilha={FLOW_BREADCRUMB}
          className="mb-8 text-navy-100/80"
        />
        <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
          <div>
            <div className="mb-5">
              <BrandLogo
                src="/brand/leadforge-flow/logo.png"
                nome="LeadForge Flow"
                largura={128}
                altura={128}
                className="h-28 w-28 rounded-2xl bg-white p-1 shadow-lg shadow-black/20 sm:h-32 sm:w-32"
              />
            </div>
            <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-1.5 text-sm font-semibold text-cyan-200">
              {FLOW_HERO.selo}
            </p>
            <h1
              id="flow-titulo"
              className="text-balance min-h-[8.5rem] text-[1.85rem] font-extrabold leading-[1.15] tracking-tight min-[400px]:min-h-0 min-[400px]:text-4xl sm:text-5xl lg:text-[3.4rem]"
            >
              Organize contatos,{" "}
              <span className="bg-gradient-to-r from-cyan-300 to-orange-300 bg-clip-text text-transparent">
                funil de vendas
              </span>{" "}
              e atendimento em um só lugar
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-navy-100/85">
              {FLOW_HERO.subtitulo}
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <LeadCtaButton
                origin="FlowHero"
                className="group inline-flex items-center justify-center gap-2 rounded-lg bg-orange-700 px-6 py-3.5 whitespace-nowrap text-base font-bold text-white shadow-lg shadow-orange-900/30 transition-all hover:-translate-y-0.5 hover:bg-orange-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none motion-reduce:hover:translate-y-0"
              >
                {FLOW_HERO.ctaPrincipal}
                <ArrowRight
                  aria-hidden="true"
                  className="h-5 w-5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                />
              </LeadCtaButton>
              <SectionLink
                section="recursos"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/30 px-6 py-3.5 whitespace-nowrap text-base font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none"
              >
                {FLOW_HERO.ctaSecundario}
                <ChevronDown aria-hidden="true" className="h-5 w-5" />
              </SectionLink>
              <ProductAccessLinks
                entrarHref={painelUrl("/login?produto=flow")}
                criarContaHref={comOferta ? painelUrl("/cadastro") : null}
              />
            </div>
            <ul className="mt-8 space-y-2.5">
              {FLOW_HERO.apoio.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2.5 text-sm text-navy-100/90"
                >
                  <CheckCircle2
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan-300"
                  />
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <FlowPreview />
        </div>
      </Container>
    </section>
  );
}
