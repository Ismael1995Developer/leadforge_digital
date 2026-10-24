import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { RelatoriosView } from "@frontend/components/panel/relatorios/RelatoriosView";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function RelatoriosPage() {
  const [space, session] = await Promise.all([getActiveSpace(), auth()]);
  if (!space.showReports) redirect("/dashboard");

  const user = session?.user as
    | {
        id: string;
        name?: string | null;
        email?: string | null;
        role?: string | null;
      }
    | undefined;

  return (
    <RelatoriosView
      key={space.id}
      space={space}
      currentUserId={user?.id ?? ""}
      currentUserName={user?.name ?? "Você"}
      currentUserEmail={user?.email ?? ""}
      isAdmin={user?.role === "admin"}
    />
  );
}
