/**
 * Landing do Legispro (`/legispro`). View portável: serve a rota do Next
 * (`Front_End/src/app/legispro/page.tsx`, a de produção) e a do Astro
 * (`WebSite/src/pages/legispro.astro`). Texto em `content/legispro`.
 * Conversão: `LeadDialog` e WhatsApp de vendas. O login do app fica só no
 * menu "Entrar" do cabeçalho, não na landing (decisão do dono, 2026-11-13).
 */
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { FaqSection } from "@website/components/shared/FaqSection";
import { Container } from "@website/components/ui/Container";
import { Section } from "@website/components/ui/Section";
import {
  LegisproCtaFinal,
  LegisproHero,
  LegisproModulos,
  LegisproSeguranca,
} from "@website/components/sections/legispro/LegisproSections";
import {
  LEGISPRO_FAQ,
  LEGISPRO_WHATSAPP_MENSAGEM,
  legisproSoftwareSchema,
} from "@website/content/legispro";

export function LegisproView() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(legisproSoftwareSchema()),
        }}
      />
      <HeaderHome />
      <main>
        <LegisproHero />
        <LegisproModulos />
        <LegisproSeguranca />
        <Section background="muted" id="perguntas">
          <Container size="md">
            <FaqSection
              perguntas={LEGISPRO_FAQ}
              titulo="Perguntas frequentes sobre o Legispro"
              id="faq"
            />
          </Container>
        </Section>
        <LegisproCtaFinal />
      </main>
      <Footer />
      <WhatsAppFloat
        mensagem={LEGISPRO_WHATSAPP_MENSAGEM}
        source="legispro-float"
      />
    </>
  );
}
