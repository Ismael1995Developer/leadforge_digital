import { redirect } from "next/navigation";
import { AcessosPanel } from "@frontend/components/panel/acessos/AcessosPanel";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function AcessosPage() {
  const space = await getActiveSpace();
  if (!space.showAccessVault) redirect("/dashboard");
  return <AcessosPanel key={space.id} space={space} />;
}
