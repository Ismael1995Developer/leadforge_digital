import type { Metadata } from "next";
import HeaderHome from "../components/layout/HeaderHome";
import { Footer } from "../components/layout/Footer";
import { HeroSection } from "../components/sections/HeroSection";
import { MarketingSection } from "../components/sections/MarketingSection";
import { DesenvolvimentoSection } from "../components/sections/DesenvolvimentoSection";
import { BeyondWebsiteSection } from "../components/sections/BeyondWebsiteSection";
import { ProcessSection } from "../components/sections/ProcessSection";
import { Projects } from "../components/sections/Projects";
import { FAQ } from "../components/sections/FAQ";
import { Contact } from "../components/sections/Contact";

export const metadata: Metadata = {
  title: "LeadForge Digital — Agência de Marketing e Desenvolvimento",
  description:
    "Geração de leads, gestão de tráfego, criação de sites e automações para transformar sua presença digital em resultados reais.",
};

export default function HomePage() {
  return (
    <>
      <HeaderHome />
      <main>
        <HeroSection />
        <MarketingSection />
        <DesenvolvimentoSection />
        <BeyondWebsiteSection />
        <ProcessSection />
        <Projects />
        <FAQ />
        <Contact />
      </main>
      <Footer />
    </>
  );
}
