import { ArrowRight, ChevronDown, MessageCircle } from "lucide-react";
import { Container } from "@website/components/ui/Container";
import { Section } from "@website/components/ui/Section";
import { LeadCtaButton } from "@website/components/shared/LeadCtaButton";
import { MetaContactLink } from "@website/components/shared/MetaContactLink";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { SectionLink } from "@website/components/shared/SectionLink";
import { BrandLogo } from "@website/components/shared/BrandLogo";
import { ProductAccessLinks } from "@website/components/shared/ProductAccessLinks";
import {
  LEGISPRO_BREADCRUMB,
  LEGISPRO_CTA_FINAL,
  LEGISPRO_HERO,
  LEGISPRO_MODULOS,
  LEGISPRO_MODULOS_INTRO,
  LEGISPRO_SEGURANCA,
  legisproWhatsappUrl,
} from "@website/content/legispro";

const BTN_PRIMARIO =
  "group inline-flex items-center justify-center gap-2 rounded-lg bg-orange-700 px-6 py-3.5 whitespace-nowrap text-base font-bold text-white shadow-lg shadow-orange-900/30 transition-all hover:-translate-y-0.5 hover:bg-orange-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none motion-reduce:hover:translate-y-0";
const BTN_SECUNDARIO =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-white/30 px-6 py-3.5 whitespace-nowrap text-base font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none";

/** Único H1 da página. `appUrl` (env pública) liga o botão "Entrar". */
export function LegisproHero({ appUrl }: { appUrl: string | null }) {
  return (
    <section
      aria-labelledby="legispro-titulo"
      className="relative overflow-hidden bg-navy-950 pb-16 pt-28 text-white sm:pb-20 sm:pt-32 lg:pb-24"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_30rem_at_85%_-10%,rgba(0,184,217,0.22),transparent),radial-gradient(40rem_28rem_at_-5%_100%,rgba(255,122,26,0.14),transparent)]"
      />
      <Container className="relative z-10">
        <Breadcrumbs
          trilha={LEGISPRO_BREADCRUMB}
          className="mb-8 text-navy-100/80"
        />
        <div className="max-w-3xl">
          <div className="mb-5">
            <BrandLogo
              src="/brand/legispro/logo.png"
              nome="Legispro"
              largura={171}
              altura={128}
              className="h-28 w-auto rounded-2xl bg-white p-2 shadow-lg shadow-black/20 sm:h-32"
            />
          </div>
          <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-1.5 text-sm font-semibold text-cyan-200">
            {LEGISPRO_HERO.selo}
          </p>
          <h1
            id="legispro-titulo"
            className="text-balance text-[1.85rem] font-extrabold leading-[1.15] tracking-tight sm:text-5xl lg:text-[3.4rem]"
          >
            {LEGISPRO_HERO.titulo}
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-navy-100/85">
            {LEGISPRO_HERO.subtitulo}
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <LeadCtaButton origin="LegisproHero" className={BTN_PRIMARIO}>
              {LEGISPRO_HERO.ctaPrincipal}
              <ArrowRight aria-hidden="true" className="h-5 w-5" />
            </LeadCtaButton>
            <SectionLink section="modulos" className={BTN_SECUNDARIO}>
              {LEGISPRO_HERO.ctaSecundario}
              <ChevronDown aria-hidden="true" className="h-5 w-5" />
            </SectionLink>
            <ProductAccessLinks entrarHref={appUrl} />
          </div>
        </div>
      </Container>
    </section>
  );
}

export function LegisproModulos() {
  return (
    <Section background="default" id="modulos">
      <Container>
        <div className="max-w-2xl">
          <h2 className="text-3xl font-extrabold tracking-tight text-navy-950 sm:text-4xl">
            Módulos do sistema
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-slate-700">
            {LEGISPRO_MODULOS_INTRO}
          </p>
        </div>
        <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {LEGISPRO_MODULOS.map((m) => (
            <li
              key={m.titulo}
              className="rounded-2xl border border-slate-200 bg-slate-50 p-6"
            >
              <h3 className="text-lg font-bold text-navy-950">{m.titulo}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-700">
                {m.texto}
              </p>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}

export function LegisproSeguranca() {
  return (
    <Section background="dark" id="seguranca">
      <Container>
        <h2 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
          Segurança, privacidade e controle de acesso
        </h2>
        <ul className="mt-10 grid gap-5 md:grid-cols-3">
          {LEGISPRO_SEGURANCA.map((s) => (
            <li
              key={s.titulo}
              className="rounded-2xl border border-white/10 bg-white/5 p-6"
            >
              <h3 className="text-lg font-bold text-white">{s.titulo}</h3>
              <p className="mt-2 text-sm leading-relaxed text-navy-100/85">
                {s.texto}
              </p>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}

export function LegisproCtaFinal() {
  return (
    <Section background="navy" id="demonstracao">
      <Container size="lg">
        <div className="rounded-3xl border border-white/15 bg-gradient-to-br from-navy-900 via-navy-950 to-navy-900 p-8 text-center sm:p-12">
          <h2 className="mx-auto max-w-2xl text-balance text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            {LEGISPRO_CTA_FINAL.titulo}
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-lg leading-relaxed text-navy-100/85">
            {LEGISPRO_CTA_FINAL.texto}
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <LeadCtaButton origin="LegisproCtaFinal" className={BTN_PRIMARIO}>
              {LEGISPRO_CTA_FINAL.ctaPrincipal}
              <ArrowRight aria-hidden="true" className="h-5 w-5" />
            </LeadCtaButton>
            <MetaContactLink
              source="legispro-cta-final"
              href={legisproWhatsappUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className={BTN_SECUNDARIO}
            >
              <MessageCircle aria-hidden="true" className="h-5 w-5" />
              {LEGISPRO_CTA_FINAL.ctaWhatsapp}
              <span className="sr-only"> (abre em nova aba)</span>
            </MetaContactLink>
          </div>
        </div>
      </Container>
    </Section>
  );
}
