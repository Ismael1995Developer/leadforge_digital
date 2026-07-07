import type { Metadata } from "next";
import HeaderHome from "../../../components/layout/HeaderHome";
import { Footer } from "../../../components/layout/Footer";
import { WhatsAppFloat } from "@/components/shared/WhatsAppFloat";
import { DesenvolvimentoSection } from "../../../components/sections/DesenvolvimentoSection";
import { BeyondWebsiteSection } from "../../../components/sections/BeyondWebsiteSection";
import { Contact } from "../../../components/sections/Contact";

export const metadata: Metadata = {
  title: "Desenvolvimento Web Moderno — LeadForge Digital",
  description:
    "Sites, landing pages e aplicações rápidas e otimizadas com Next.js e React, focadas em performance, SEO e conversão.",
};

export default function DesenvolvimentoModernoPage() {
  return (
    <>
      <HeaderHome />
      <main>
        <DesenvolvimentoSection />
        <BeyondWebsiteSection />
        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
