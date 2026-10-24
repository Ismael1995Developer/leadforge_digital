import { redirect } from "next/navigation";
import { FinanceiroPanel } from "@frontend/components/panel/financeiro/FinanceiroPanel";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function FinanceiroPage() {
  const space = await getActiveSpace();
  if (!space.showFinance) redirect("/dashboard");
  return <FinanceiroPanel key={space.id} space={space} />;
}
