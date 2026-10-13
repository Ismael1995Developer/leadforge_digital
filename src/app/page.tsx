import type { Metadata } from "next";
import HeaderHome from "../components/layout/HeaderHome";
import { Footer } from "../components/layout/Footer";
import { HeroSection } from "../components/sections/HeroSection";
import { ServicosSection } from "../components/sections/ServicosSection";
import { Publico } from "../components/sections/Publico";
import { WhatsAppIaSection } from "../components/sections/WhatsAppIaSection";
import { BioGeneratorSection } from "../components/sections/BioGeneratorSection";
import { MarketingSection } from "../components/sections/MarketingSection";
import { DesenvolvimentoSection } from "../components/sections/DesenvolvimentoSection";
import { BeyondWebsiteSection } from "../components/sections/BeyondWebsiteSection";
import { Pacotes } from "../components/sections/Pacotes";
import { ProcessSection } from "../components/sections/ProcessSection";
import { Projects } from "../components/sections/Projects";
import { FAQ } from "../components/sections/FAQ";
import { Contact } from "../components/sections/Contact";
import { WhatsAppFloat } from "../components/shared/WhatsAppFloat";
import { NewsletterPopup } from "../components/shared/NewsletterPopup";
import { listPublicSitePackages } from "@/lib/sitePackages/repository";

// <Pacotes /> lê os pacotes (Presença/Crescimento/Operação Digital) do banco
// (editáveis em Comercial > Combos Site) — a página precisa ser dinâmica pra
// não congelar esse conteúdo no build (mesmo trade-off já aceito em
// /crm-whatsapp-ia para ProvaSocialStats/CompanyInfo: consulta única e
// indexada, sem custo relevante de LCP).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    absolute:
      "LeadForge Digital — Marketing Digital, Sites e Automação em Caxias do Sul",
  },
  description:
    "Agência de marketing digital em Caxias do Sul (RS): tráfego pago, criação de sites, CRM e automação para pequenos negócios da Serra Gaúcha que querem gerar leads e organizar o atendimento.",
};

export default async function HomePage() {
  const sitePackages = await listPublicSitePackages({
    placement: "PACKAGES",
    category: "PACOTES_DIGITAIS",
  });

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
        <Pacotes sitePackages={sitePackages} />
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
