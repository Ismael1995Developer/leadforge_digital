import { auth } from "@/auth";
import { TarefasBoard } from "@frontend/components/panel/tarefas/TarefasBoard";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function TarefasPage() {
  const [space, session] = await Promise.all([getActiveSpace(), auth()]);
  const user = session?.user as
    | { id?: string; name?: string; role?: string | null }
    | undefined;
  return (
    <TarefasBoard
      key={space.id}
      space={space}
      currentUserId={user?.id ?? ""}
      currentUserName={user?.name ?? ""}
      isAdmin={user?.role === "admin"}
    />
  );
}
