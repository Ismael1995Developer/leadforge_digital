import { ArrowRight, MessageCircle } from "lucide-react";
import { Container } from "@website/components/ui/Container";
import { Section } from "@website/components/ui/Section";
import { LeadCtaButton } from "@website/components/shared/LeadCtaButton";
import { MetaContactLink } from "@website/components/shared/MetaContactLink";
import {
  FLOW_CTA_FINAL,
  flowWhatsappUrl,
} from "@website/content/leadforge-flow";

/**
 * CTA final: reutiliza o formulário de contato existente (LeadDialog) e o
 * WhatsApp oficial de vendas. Nada novo é gravado e não há cadastro nem
 * contratação aqui.
 */
export function FlowCtaFinal() {
  return (
    <Section background="navy" id="demonstracao">
      <Container size="lg">
        <div className="relative overflow-hidden rounded-3xl border border-white/15 bg-gradient-to-br from-navy-900 via-navy-950 to-navy-900 p-8 text-center sm:p-12">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-cyan-500/20 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 -left-16 h-64 w-64 rounded-full bg-orange-500/15 blur-3xl"
          />
          <div className="relative">
            <h2 className="mx-auto max-w-2xl text-balance text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
              {FLOW_CTA_FINAL.titulo}
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-lg leading-relaxed text-navy-100/85">
              {FLOW_CTA_FINAL.texto}
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <LeadCtaButton
                origin="FlowCtaFinal"
                className="group inline-flex items-center justify-center gap-2 rounded-lg bg-orange-700 px-6 py-3.5 whitespace-nowrap text-base font-bold text-white shadow-lg shadow-orange-900/30 transition-all hover:-translate-y-0.5 hover:bg-orange-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none motion-reduce:hover:translate-y-0"
              >
                {FLOW_CTA_FINAL.ctaPrincipal}
                <ArrowRight
                  aria-hidden="true"
                  className="h-5 w-5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                />
              </LeadCtaButton>
              <MetaContactLink
                source="leadforge-flow-cta-final"
                href={flowWhatsappUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/30 px-6 py-3.5 whitespace-nowrap text-base font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none"
              >
                <MessageCircle aria-hidden="true" className="h-5 w-5" />
                {FLOW_CTA_FINAL.ctaWhatsapp}
                <span className="sr-only"> (abre em nova aba)</span>
              </MetaContactLink>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  );
}
