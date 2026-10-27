/**
 * Home do site Astro (Fase W) — espelho de Front_End/src/app/page.tsx
 * sem Metadata do Next. Pacotes vêm do banco; falha → lista vazia.
 */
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
import { ProdutosHome } from "@website/components/sections/ProdutosHome";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";
import type { ProdutoHomeItem } from "@website/content/produtos";

type Props = {
  sitePackages: PublicSitePackageDTO[];
  produtoItems: ProdutoHomeItem[];
};

export function HomeView({ sitePackages, produtoItems }: Props) {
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
