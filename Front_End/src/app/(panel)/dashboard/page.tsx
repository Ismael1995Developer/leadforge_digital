import { auth } from "@/auth";
import { UnifiedDashboard } from "@frontend/components/panel/UnifiedDashboard";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { resolveMasterAccess } from "@frontend/server/master-admin";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await auth();
  const firstName = (session?.user?.name ?? "Admin").split(" ")[0];
  const space = await getActiveSpace();
  // Só decide o que mostrar; o endpoint do resumo exige Master + 2FA de novo.
  const showSaasSummary =
    Boolean(space.showSaasAdmin) && (await resolveMasterAccess()) === "ok";
  return (
    <UnifiedDashboard
      key={space.id}
      userName={firstName}
      space={space}
      showSaasSummary={showSaasSummary}
    />
  );
}
