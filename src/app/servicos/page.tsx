import {
  DesenvolvimentoSection,
  PersonalizedProjectSection,
} from "./components/sections/DesenvolvimentoSection";
import { MarketingSection } from "./components/sections/MarketingSection";
import { Services } from "./components/sections/Services";
import { Testimonials } from "./components/sections/Testimonials";
import { FAQ } from "./components/sections/FAQ";
import { Contact } from "@/components/shared/sections/Contact";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Desenvolvimento Web | Criação de Sites WordPress e Next.js",
  description:
    "Desenvolvimento de sites profissionais com WordPress e Next.js. Performance, SEO e design responsivo.",
  openGraph: {
    title: "Desenvolvimento Web | Criação de Sites WordPress e Next.js",
    description:
      "Desenvolvimento de sites profissionais com WordPress e Next.js.",
  },
};

export default function ServicosPage() {
  return (
    <div className="min-h-screen pt-32 bg-zinc-900">
      <PersonalizedProjectSection />
      <DesenvolvimentoSection />
      <MarketingSection />
      <Services />
      <Testimonials />
      <FAQ />
      <Contact />
    </div>
  );
}
