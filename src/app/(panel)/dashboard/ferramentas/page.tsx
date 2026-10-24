import { redirect } from "next/navigation";
import { FerramentasPanel } from "@frontend/components/panel/ferramentas/FerramentasPanel";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function FerramentasPage() {
  const space = await getActiveSpace();
  if (!space.showFinance) redirect("/dashboard");
  return <FerramentasPanel key={space.id} space={space} />;
}
