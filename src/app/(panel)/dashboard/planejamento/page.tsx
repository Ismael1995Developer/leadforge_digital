import { redirect } from "next/navigation";
import { PlanejamentoContasView } from "@frontend/components/panel/financeiro/PlanejamentoContasView";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function PlanejamentoPage() {
  const space = await getActiveSpace();
  if (!space.showBillPlanning) redirect("/dashboard");
  return <PlanejamentoContasView key={space.id} space={space} />;
}
