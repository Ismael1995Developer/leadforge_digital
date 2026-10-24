import { EngenhariaSection } from "@/components/servicos-dev/sections/EngenhariaSection";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Projetos de Energia Solar | Projeto Fotovoltaico",
  description:
    "Projetos técnicos de energia solar com conformidade normativa. Dimensionamento, memorial, ART e homologação.",
  openGraph: {
    title: "Projetos de Energia Solar | Projeto Fotovoltaico",
    description:
      "Projetos técnicos de energia solar com conformidade normativa.",
  },
};

export default function EnergiaSolarPage() {
  return (
    <div className="min-h-screen pt-32 bg-zinc-900">
      <EngenhariaSection />
    </div>
  );
}
