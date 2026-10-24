import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { GoogleMapsProspectingView } from "@frontend/components/panel/prospect/GoogleMapsProspectingView";
import { getActiveSpace } from "@backend/lib/spaces/server";

export const dynamic = "force-dynamic";

export default async function GoogleMapsProspectingPage() {
  const [space, session] = await Promise.all([getActiveSpace(), auth()]);
  if (!space.showProspecting) redirect("/dashboard");
  const user = session?.user as { role?: string | null } | undefined;
  // Só decide o que MOSTRAR (botão Excluir); a rota exige requireAdmin.
  return <GoogleMapsProspectingView isAdmin={user?.role === "admin"} />;
}
