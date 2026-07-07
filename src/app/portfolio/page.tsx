import type { Metadata } from "next";
import HeaderHome from "../../components/layout/HeaderHome";
import { Footer } from "../../components/layout/Footer";
import { WhatsAppFloat } from "@/components/shared/WhatsAppFloat";
import { Projects } from "../../components/sections/Projects";
import { Contact } from "../../components/sections/Contact";

export const metadata: Metadata = {
  title: "Portfólio — LeadForge Digital",
  description:
    "Projetos e cases da LeadForge Digital: sites, campanhas e automações que geraram resultados para nossos clientes.",
};

export default function PortfolioPage() {
  return (
    <>
      <HeaderHome />
      <main>
        <Projects />
        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
