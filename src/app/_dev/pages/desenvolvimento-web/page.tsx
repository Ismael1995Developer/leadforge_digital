import { DesenvolvimentoSection } from "../../../components/servicos-dev/sections/DesenvolvimentoSection";
import { MarketingSection } from "../../../components/servicos-dev/sections/MarketingSection";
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

export default function DesenvolvimentoWebPage() {
  return (
    <div className="min-h-screen pt-32">
      <DesenvolvimentoSection />
      <MarketingSection />
    </div>
  );
}
