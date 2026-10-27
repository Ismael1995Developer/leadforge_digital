import { ClinicaEsteticaDemo } from "@website/components/portfolio-demos/ClinicaEsteticaDemo";
import { getDemoLandingPage } from "@website/content/demoLandingPages";

const demo = getDemoLandingPage("clinica-estetica");


export function DemoClinView() {
  return <ClinicaEsteticaDemo demo={demo} />;
}
