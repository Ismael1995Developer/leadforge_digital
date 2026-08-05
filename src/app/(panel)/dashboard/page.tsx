import { auth } from "@/auth";
import { UnifiedDashboard } from "@/components/panel/UnifiedDashboard";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await auth();
  const firstName = (session?.user?.name ?? "Admin").split(" ")[0];
  const space = await getActiveSpace();
  return <UnifiedDashboard key={space.id} userName={firstName} space={space} />;
}
