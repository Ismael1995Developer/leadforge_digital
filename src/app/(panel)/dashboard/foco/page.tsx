import { redirect } from "next/navigation";
import { FocoView } from "@frontend/components/panel/foco/FocoView";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function FocoPage() {
  const space = await getActiveSpace();
  // Modo Foco trabalha sobre Tarefas (estimatedMinutes); espaços de Projetos
  // (ex.: solar) não têm esse fluxo.
  if (space.showProjects) redirect("/dashboard");
  return <FocoView key={space.id} space={space} />;
}
