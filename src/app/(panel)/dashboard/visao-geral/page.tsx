import { Dashboard } from "@/components/panel/Dashboard";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function DashboardKpisPage() {
  const space = await getActiveSpace();
  return <Dashboard key={space.id} space={space} />;
}
