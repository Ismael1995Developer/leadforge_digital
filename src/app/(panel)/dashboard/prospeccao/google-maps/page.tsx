import { redirect } from "next/navigation";
import { GoogleMapsProspectingView } from "@/components/panel/prospect/GoogleMapsProspectingView";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function GoogleMapsProspectingPage() {
  const space = await getActiveSpace();
  if (!space.showProspecting) redirect("/dashboard");
  return <GoogleMapsProspectingView />;
}
