import { redirect } from "next/navigation";
import { PlanejamentoContasView } from "@/components/panel/financeiro/PlanejamentoContasView";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function PlanejamentoPage() {
  const space = await getActiveSpace();
  if (!space.showBillPlanning) redirect("/dashboard");
  return <PlanejamentoContasView key={space.id} space={space} />;
}
