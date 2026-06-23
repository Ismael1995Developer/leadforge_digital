import { redirect } from "next/navigation";
import { PropostasList } from "@/components/panel/propostas/PropostasList";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function PropostasPage() {
  const space = await getActiveSpace();
  if (!space.showCommercial) redirect("/dashboard");
  return <PropostasList key={space.id} space={space} />;
}
