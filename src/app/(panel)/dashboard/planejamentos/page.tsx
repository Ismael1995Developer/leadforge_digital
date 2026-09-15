import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { ProjetosWorkspaceView } from "@/components/panel/planejamentos/ProjetosWorkspaceView";
import { getActiveSpace } from "@/lib/spaces/server";

export const dynamic = "force-dynamic";

/** MyFamily → Projetos. Só nos espaços com a área ligada. */
export default async function PlanejamentosPage() {
  const [space, session] = await Promise.all([getActiveSpace(), auth()]);
  if (!space.showProjectWorkspace) redirect("/dashboard");
  const user = session?.user as { role?: string | null } | undefined;
  return (
    <ProjetosWorkspaceView key={space.id} isAdmin={user?.role === "admin"} />
  );
}
