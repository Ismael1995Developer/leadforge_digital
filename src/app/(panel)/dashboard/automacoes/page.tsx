import { redirect } from "next/navigation";
import { AutomacoesPanel } from "@/components/panel/automacoes/AutomacoesPanel";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function AutomacoesPage() {
  const space = await getActiveSpace();
  if (!space.showAutomations) redirect("/dashboard");
  return <AutomacoesPanel key={space.id} space={space} />;
}
