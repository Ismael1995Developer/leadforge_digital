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
import { Pacotes } from "@website/components/sections/Pacotes";
import { ProcessSection } from "@website/components/sections/ProcessSection";
import { Projects } from "@website/components/sections/Projects";
import { FAQ } from "@website/components/sections/FAQ";
import { Contact } from "@website/components/sections/Contact";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { NewsletterPopup } from "@website/components/shared/NewsletterPopup";
import { listPublicSitePackages } from "@backend/lib/sitePackages/repository";
import { buildHomeItems, produtosDaHome } from "@website/content/produtos";
import { ProdutosHome } from "@website/components/sections/ProdutosHome";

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
  // Seção de produtos (5A.11): preço e período vêm dos SitePackages dos planos.
  const produtosHome = produtosDaHome();
  const produtoPlans =
    produtosHome.length > 0
      ? await listPublicSitePackages({
          slugs: [...new Set(produtosHome.flatMap((p) => p.planSlugs))],
        })
      : [];
  const produtoItems = buildHomeItems(produtosHome, produtoPlans);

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
        <ProdutosHome items={produtoItems} />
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
