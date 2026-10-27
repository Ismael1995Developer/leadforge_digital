import { PetshopDemo } from "@website/components/portfolio-demos/PetshopDemo";
import { getDemoLandingPage } from "@website/content/demoLandingPages";

const demo = getDemoLandingPage("petshop");


export function DemoPetView() {
  return <PetshopDemo demo={demo} />;
}
