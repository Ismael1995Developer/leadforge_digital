import { redirect } from "next/navigation";
import { Comercial } from "@frontend/components/panel/comercial/Comercial";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function ComercialPage() {
  const space = await getActiveSpace();
  // Espaços sem módulo comercial não têm essa tela.
  if (!space.showCommercial) redirect("/dashboard");
  return <Comercial key={space.id} space={space} />;
}
