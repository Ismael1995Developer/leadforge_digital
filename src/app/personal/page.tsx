import { HeaderPessoal } from "./components/HeaderPessoal";
import { Footer } from "@/components/layout/Footer";
import { HeroPersonal } from "./components/sections/HeroPersonal";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "José Ismael Correia — Desenvolvedor Front-end & Analista de Sistemas",
  description:
    "Desenvolvedor Front-end com foco em performance e conversão. Trabalho com JavaScript, TypeScript, Next.js, React e Node.js.",
};

export default function PersonalHomePage() {
  return (
    <div className="min-h-screen">
      <HeaderPessoal />
      <HeroPersonal />
      <Footer />
    </div>
  );
}
