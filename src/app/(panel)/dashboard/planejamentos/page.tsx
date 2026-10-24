import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { ProjetosWorkspaceView } from "@frontend/components/panel/planejamentos/ProjetosWorkspaceView";
import { projectsLabel } from "@backend/lib/spaces/config";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

/** Área de Projetos — só nos espaços com ela ligada. O rótulo vem do
 *  espaço ("Desenvolvimento" no Ultratech Sistemas); a rota é uma só. */
export default async function PlanejamentosPage() {
  const [space, session] = await Promise.all([getActiveSpace(), auth()]);
  if (!space.showProjectWorkspace) redirect("/dashboard");
  const user = session?.user as { role?: string | null } | undefined;
  return (
    <ProjetosWorkspaceView
      key={space.id}
      isAdmin={user?.role === "admin"}
      label={projectsLabel(space)}
    />
  );
}
