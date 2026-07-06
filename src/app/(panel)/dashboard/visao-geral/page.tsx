import { Dashboard } from "@/components/panel/Dashboard";
import { FinanceDashboard } from "@/components/panel/financeiro/FinanceDashboard";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function DashboardKpisPage() {
  const space = await getActiveSpace();
  if (space.showFinanceDashboard) {
    return <FinanceDashboard key={space.id} space={space} />;
  }
  return <Dashboard key={space.id} space={space} />;
}
