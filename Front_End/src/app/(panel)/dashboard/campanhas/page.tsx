import { redirect } from "next/navigation";
import { CampanhasView } from "@frontend/components/panel/campanhas/CampanhasView";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function CampanhasPage() {
  const space = await getActiveSpace();
  if (!space.showCampaigns) redirect("/dashboard");
  return <CampanhasView />;
}
