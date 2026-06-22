import type { Metadata } from "next";
import HeaderHome from "../components/layout/HeaderHome";
import { Footer } from "../components/layout/Footer";
import { HeroSection } from "../components/sections/HeroSection";
import { Publico } from "../components/sections/Publico";
import { MarketingSection } from "../components/sections/MarketingSection";
import { DesenvolvimentoSection } from "../components/sections/DesenvolvimentoSection";
import { BeyondWebsiteSection } from "../components/sections/BeyondWebsiteSection";
import { Pacotes } from "../components/sections/Pacotes";
import { ProcessSection } from "../components/sections/ProcessSection";
import { Projects } from "../components/sections/Projects";
import { FAQ } from "../components/sections/FAQ";
import { Contact } from "../components/sections/Contact";

export const metadata: Metadata = {
  title: {
    absolute:
      "LeadForge Digital — Marketing, Automação e Sites para Pequenos Negócios",
  },
  description:
    "Agência de marketing, automação e tecnologia para pequenos negócios: tráfego pago, sites, CRM, presença local e processos comerciais que geram leads e organizam o atendimento.",
};

export default function HomePage() {
  return (
    <>
      <HeaderHome />
      <main>
        <HeroSection />
        <Publico />
        <MarketingSection />
        <DesenvolvimentoSection />
        <BeyondWebsiteSection />
        <Pacotes />
        <ProcessSection />
        <Projects />
        <FAQ />
        <Contact />
      </main>
      <Footer />
    </>
  );
}
