import type { Metadata } from "next";
import { PetshopDemo } from "@/components/portfolio-demos/PetshopDemo";
import { getDemoLandingPage } from "@/content/demoLandingPages";

const demo = getDemoLandingPage("petshop");

export const metadata: Metadata = {
  title: `Demonstração: landing page para ${demo.nicho.toLowerCase()}`,
  description: demo.resumo,
};

export default function PetshopDemoPage() {
  return <PetshopDemo demo={demo} />;
}
