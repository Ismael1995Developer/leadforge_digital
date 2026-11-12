/**
 * Landing do LeadForge Flow (`/leadforge-flow`). View portável: serve a rota
 * do Next (`Front_End/src/app/leadforge-flow`) e a do Astro
 * (`WebSite/src/pages/leadforge-flow.astro`). Texto em `content/leadforge-flow`.
 *
 * Conversão: reutiliza o formulário de contato (`LeadDialog`) e o WhatsApp de
 * vendas. Não há cadastro, checkout nem armazenamento novo.
 */
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { FaqSection } from "@website/components/shared/FaqSection";
import { Container } from "@website/components/ui/Container";
import { Section } from "@website/components/ui/Section";
import { FlowHero } from "@website/components/sections/leadforge-flow/FlowHero";
import {
  FlowCanais,
  FlowProblemas,
  FlowRecursos,
} from "@website/components/sections/leadforge-flow/FlowRecursos";
import {
  FlowPassos,
  FlowPlanos,
  FlowPublico,
  FlowSeguranca,
} from "@website/components/sections/leadforge-flow/FlowOperacao";
import type { PublicOffer } from "@backend/lib/saas-catalog/public-offer";
import { FlowCtaFinal } from "@website/components/sections/leadforge-flow/FlowCtaFinal";
import {
  FLOW_FAQ,
  FLOW_WHATSAPP_MENSAGEM,
  flowSoftwareSchema,
} from "@website/content/leadforge-flow";

export function LeadforgeFlowView({
  oferta = null,
}: {
  /** Oferta comercial publicada (Feature-022.3); sem ela, só a estrutura. */
  oferta?: PublicOffer | null;
}) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(flowSoftwareSchema()),
        }}
      />
      <HeaderHome />
      <main>
        <FlowHero comOferta={Boolean(oferta)} />
        <FlowProblemas />
        <FlowRecursos />
        <FlowCanais />
        <FlowPassos />
        <FlowPublico />
        <FlowPlanos oferta={oferta} />
        <FlowSeguranca />
        <Section background="muted" id="perguntas">
          <Container size="md">
            <FaqSection
              perguntas={FLOW_FAQ}
              titulo="Perguntas frequentes sobre o LeadForge Flow"
              id="faq"
            />
          </Container>
        </Section>
        <FlowCtaFinal />
      </main>
      <Footer />
      <WhatsAppFloat
        mensagem={FLOW_WHATSAPP_MENSAGEM}
        source="leadforge-flow-float"
      />
    </>
  );
}
