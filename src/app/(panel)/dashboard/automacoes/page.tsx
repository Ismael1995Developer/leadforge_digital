import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AutomacoesPanel } from "@/components/panel/automacoes/AutomacoesPanel";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function AutomacoesPage() {
  const space = await getActiveSpace();
  if (!space.showAutomations) redirect("/dashboard");

  const session = await auth();
  const isAdmin =
    (session?.user as { role?: string | null } | undefined)?.role === "admin";

  return <AutomacoesPanel key={space.id} space={space} isAdmin={isAdmin} />;
}
