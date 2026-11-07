import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { loadHubHome } from "@backend/lib/client-hub/access";
import { HubPainel } from "./HubPainel";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Client Hub",
  robots: { index: false, follow: false },
};

export default async function HubPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  try {
    const home = await loadHubHome(session.user.id);
    return <HubPainel initial={home} loadError={null} />;
  } catch {
    return (
      <HubPainel initial={null} loadError="Não foi possível carregar o Hub." />
    );
  }
}
