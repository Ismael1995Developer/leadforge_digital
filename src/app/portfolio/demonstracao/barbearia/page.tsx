import type { Metadata } from "next";
import { BarbeariaDemo } from "@/components/portfolio-demos/BarbeariaDemo";
import { getDemoLandingPage } from "@/content/demoLandingPages";

const demo = getDemoLandingPage("barbearia");

export const metadata: Metadata = {
  title: `Demonstração: landing page para ${demo.nicho.toLowerCase()}`,
  description: demo.resumo,
};

export default function BarbeariaDemoPage() {
  return <BarbeariaDemo demo={demo} />;
}
