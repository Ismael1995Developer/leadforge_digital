import { HeaderPessoal } from "@/app/personal/components/HeaderPessoal";
import { About } from "../components/sections/About";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sobre | José Ismael Correia",
  description:
    "Conheça a trajetória, formação e experiência de José Ismael Correia como desenvolvedor front-end e analista de sistemas.",
  openGraph: {
    title: "Sobre | José Ismael Correia",
    description:
      "Conheça a trajetória, formação e experiência de José Ismael Correia como desenvolvedor front-end e analista de sistemas.",
  },
};

export default function SobrePage() {
  return (
    <>
      <HeaderPessoal />
      <div className="min-h-screen pt-32 bg-zinc-900">
        <About />
      </div>
    </>
  );
}
