import { redirect } from "next/navigation";
import { CampanhasView } from "@/components/panel/campanhas/CampanhasView";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function CampanhasPage() {
  const space = await getActiveSpace();
  if (!space.showCampaigns) redirect("/dashboard");
  return <CampanhasView />;
}
