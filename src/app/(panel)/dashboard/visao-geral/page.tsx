import { Dashboard } from "@/components/panel/Dashboard";
import { FinanceDashboard } from "@/components/panel/financeiro/FinanceDashboard";
import { PrecificaDashboard } from "@/components/panel/precifica/PrecificaDashboard";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function DashboardKpisPage() {
  const space = await getActiveSpace();
  const main = space.showFinanceDashboard ? (
    <FinanceDashboard key={space.id} space={space} />
  ) : (
    <Dashboard key={space.id} space={space} />
  );
  return (
    <>
      {main}
      {space.showCommercial && (
        <div className="px-4 pb-8 sm:px-6 lg:px-8">
          <PrecificaDashboard />
        </div>
      )}
    </>
  );
}
