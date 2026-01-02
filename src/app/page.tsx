import { HeaderHome } from "@/components/layout/HeaderHome";
import { HeroSlider } from "./components/sections/HeroSlider";
import { WhatAreYouLookingFor } from "./components/sections/WhatAreYouLookingFor";
import { MainServices } from "./components/sections/MainServices";
import { Authority } from "./components/sections/Authority";
import { FinalCTA } from "./components/sections/FinalCTA";
import type { Metadata } from "next";
import { Footer } from "@/components/layout/Footer";

export const metadata: Metadata = {
  title: "José Ismael Correia — Desenvolvedor Front-end & Analista de Sistemas",
  description:
    "Soluções digitais e tecnológicas para transformar ideias em negócios reais. Desenvolvimento web, e-commerce, automações e projetos técnicos.",
};

export default function HomePage() {
  return (
    <div className="min-h-screen">
      <HeaderHome />
      <HeroSlider />
      <WhatAreYouLookingFor />
      <MainServices />
      <Authority />
      <FinalCTA />
      <Footer />
    </div>
  );
}
