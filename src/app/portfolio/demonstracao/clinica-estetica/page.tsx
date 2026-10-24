import type { Metadata } from "next";
import { ClinicaEsteticaDemo } from "@website/components/portfolio-demos/ClinicaEsteticaDemo";
import { getDemoLandingPage } from "@website/content/demoLandingPages";

const demo = getDemoLandingPage("clinica-estetica");

export const metadata: Metadata = {
  title: `Demonstração: landing page para ${demo.nicho.toLowerCase()}`,
  description: demo.resumo,
};

export default function ClinicaEsteticaDemoPage() {
  return <ClinicaEsteticaDemo demo={demo} />;
}
