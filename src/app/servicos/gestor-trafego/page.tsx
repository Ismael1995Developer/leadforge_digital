import type { Metadata } from "next";
import HeaderHome from "../../../components/layout/HeaderHome";
import { Footer } from "../../../components/layout/Footer";
import { WhatsAppFloat } from "@/components/shared/WhatsAppFloat";
import { MarketingSection } from "../../../components/sections/MarketingSection";
import { Contact } from "../../../components/sections/Contact";

export const metadata: Metadata = {
  title: "Gestão de Tráfego — LeadForge Digital",
  description:
    "Campanhas de Google Ads e Meta Ads orientadas a leads e vendas, com acompanhamento de resultados e otimização contínua.",
};

export default function GestorTrafegoPage() {
  return (
    <>
      <HeaderHome />
      <main>
        <MarketingSection />
        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
