import { TarefasBoard } from "@/components/panel/tarefas/TarefasBoard";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function TarefasPage() {
  const space = await getActiveSpace();
  return <TarefasBoard key={space.id} space={space} />;
}
