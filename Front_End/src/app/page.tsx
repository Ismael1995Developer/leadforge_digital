import type { Metadata } from "next";
import HeaderHome from "@website/components/layout/HeaderHome";
import { Footer } from "@website/components/layout/Footer";
import { HeroSection } from "@website/components/sections/HeroSection";
import { ServicosSection } from "@website/components/sections/ServicosSection";
import { Publico } from "@website/components/sections/Publico";
import { WhatsAppIaSection } from "@website/components/sections/WhatsAppIaSection";
import { BioGeneratorSection } from "@website/components/sections/BioGeneratorSection";
import { MarketingSection } from "@website/components/sections/MarketingSection";
import { DesenvolvimentoSection } from "@website/components/sections/DesenvolvimentoSection";
import { BeyondWebsiteSection } from "@website/components/sections/BeyondWebsiteSection";
import { HomeCommercial } from "@website/components/sections/HomeCommercial";
import { ProcessSection } from "@website/components/sections/ProcessSection";
import { Projects } from "@website/components/sections/Projects";
import { FAQ } from "@website/components/sections/FAQ";
import { Contact } from "@website/components/sections/Contact";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { NewsletterPopup } from "@website/components/shared/NewsletterPopup";
// Pacotes e preços chegam no cliente (`/api/public/site`). A página não lê
// cookie nem o banco, então o build pode guardá-la. O número é literal: o
// Next não aceita constante importada aqui. Tem de bater com
// PUBLIC_PAGE_REVALIDATE_SECONDS (300).
export const revalidate = 300;

export const metadata: Metadata = {
  title: {
    absolute: "LeadForge Digital — Marketing Digital, Sites e Automação",
  },
  description:
    "Agência de marketing digital: tráfego pago, criação de sites, CRM e automação para pequenos negócios de todo o Brasil que querem gerar leads e organizar o atendimento.",
};

export default function HomePage() {
  return (
    <>
      <HeaderHome />
      <main>
        <HeroSection />
        <ServicosSection />
        <Publico />
        <MarketingSection />
        <DesenvolvimentoSection />
        <BeyondWebsiteSection />
        <Projects showStack={false} />
        <HomeCommercial />
        <WhatsAppIaSection />
        <BioGeneratorSection />
        <ProcessSection />
        <FAQ />
        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
      <NewsletterPopup />
    </>
  );
}
