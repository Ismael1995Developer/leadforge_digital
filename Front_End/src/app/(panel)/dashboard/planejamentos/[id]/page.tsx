import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { ProjetoDetalheView } from "@frontend/components/panel/planejamentos/ProjetoDetalheView";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

/** MyFamily → Projetos → detalhe. */
export default async function PlanejamentoDetalhePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [{ id }, space, session] = await Promise.all([
    params,
    getActiveSpace(),
    auth(),
  ]);
  if (!space.showProjectWorkspace) redirect("/dashboard");
  const user = session?.user as
    | { id?: string; name?: string | null; role?: string | null }
    | undefined;

  return (
    <ProjetoDetalheView
      key={`${space.id}:${id}`}
      projectId={id}
      space={space}
      isAdmin={user?.role === "admin"}
      currentUserId={user?.id}
      currentUserName={user?.name ?? "Você"}
    />
  );
}
