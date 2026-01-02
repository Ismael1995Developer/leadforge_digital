import { HeaderPessoal } from "@/app/personal/components/HeaderPessoal";
import { Projects } from "../components/sections/Projects";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Portfólio | José Ismael Correia",
  description:
    "Veja os projetos desenvolvidos por José Ismael Correia, incluindo sites, sistemas web e aplicações front-end.",
  openGraph: {
    title: "Portfólio | José Ismael Correia",
    description:
      "Veja os projetos desenvolvidos por José Ismael Correia, incluindo sites, sistemas web e aplicações front-end.",
  },
};

export default function PortfolioPage() {
  return (
    <>
      <HeaderPessoal />
      <div className="min-h-screen">
        <Projects />
      </div>
    </>
  );
}
