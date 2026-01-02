import { HeaderPessoal } from "@/app/personal/components/HeaderPessoal";
import { Contact } from "@/components/shared/sections/Contact";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contato | José Ismael Correia",
  description:
    "Entre em contato com José Ismael Correia para projetos de desenvolvimento web, front-end e sistemas.",
  openGraph: {
    title: "Contato | José Ismael Correia",
    description:
      "Entre em contato com José Ismael Correia para projetos de desenvolvimento web, front-end e sistemas.",
  },
};

export default function ContatoPage() {
  return (
    <div className="min-h-screen bg-zinc-900">
      <HeaderPessoal />
      <div className="pt-32">
        <Contact />
      </div>
    </div>
  );
}
