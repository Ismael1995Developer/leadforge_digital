import HeaderHome from "../components/layout/HeaderHome";
import { HeroSlider } from "./components/sections/HeroSlider";
import { BannerCarousel } from "./components/sections/BannerCarousel";
import { WhatAreYouLookingFor } from "./components/sections/WhatAreYouLookingFor";
import { MainServices } from "./components/sections/MainServices";
import { Authority } from "./components/sections/Authority";
import { FinalCTA } from "./components/sections/FinalCTA";
import type { Metadata } from "next";
import { Footer } from "../components/layout/Footer";
import { getWordPressPosts, type WordPressPost } from "@/lib/wordpress";

export const metadata: Metadata = {
  title: "José Ismael Correia — Desenvolvedor Front-end & Analista de Sistemas",
  description:
    "Soluções digitais e tecnológicas para transformar ideias em negócios reais. Desenvolvimento web, e-commerce, automações e projetos técnicos.",
};

export default async function HomePage() {
  // Buscar posts do WordPress para o banner carrossel
  let posts: WordPressPost[] = [];
  try {
    posts = await getWordPressPosts({
      perPage: 5,
      orderby: "date",
      order: "desc",
    });
  } catch (error) {
    console.error("Erro ao buscar posts do WordPress:", error);
  }

  return (
    <div className="min-h-screen">
      <HeaderHome />
      <HeroSlider />
      {posts.length > 0 && <BannerCarousel posts={posts} />}
      <WhatAreYouLookingFor />
      <MainServices />
      <Authority />
      <FinalCTA />
      <Footer />
    </div>
  );
}
