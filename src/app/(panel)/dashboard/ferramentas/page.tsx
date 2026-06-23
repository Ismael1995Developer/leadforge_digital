import { redirect } from "next/navigation";
import { FerramentasPanel } from "@/components/panel/ferramentas/FerramentasPanel";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function FerramentasPage() {
  const space = await getActiveSpace();
  if (!space.showFinance) redirect("/dashboard");
  return <FerramentasPanel key={space.id} space={space} />;
}
