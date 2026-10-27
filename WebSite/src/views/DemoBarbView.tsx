import { BarbeariaDemo } from "@website/components/portfolio-demos/BarbeariaDemo";
import { getDemoLandingPage } from "@website/content/demoLandingPages";

const demo = getDemoLandingPage("barbearia");


export function DemoBarbView() {
  return <BarbeariaDemo demo={demo} />;
}
