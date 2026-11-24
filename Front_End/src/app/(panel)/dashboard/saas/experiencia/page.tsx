import { redirect } from "next/navigation";

/** A primeira sub-aba entregue é o Onboarding (Feature-052.3). */
export default function SaasExperiencePage() {
  redirect("/dashboard/saas/experiencia/onboarding");
}
