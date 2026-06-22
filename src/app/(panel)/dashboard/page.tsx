import { auth } from "@/auth";
import { MeuDia } from "@/components/panel/MeuDia";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await auth();
  const firstName = (session?.user?.name ?? "Admin").split(" ")[0];
  return <MeuDia userName={firstName} />;
}
