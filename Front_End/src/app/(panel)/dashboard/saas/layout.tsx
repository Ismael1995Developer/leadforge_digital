import { notFound } from "next/navigation";
import { requireMasterAdmin } from "@frontend/server/master-admin";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { SaasTabs } from "@frontend/components/panel/saas/SaasTabs";

export const dynamic = "force-dynamic";

/**
 * Gestão SaaS (Feature-019). Master com 2FA em toda página filha; o item do
 * menu só esconde o link. Só existe no espaço da agência (`showSaasAdmin`).
 */
export default async function SaasLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireMasterAdmin();
  const space = await getActiveSpace();
  if (!space.showSaasAdmin) notFound();

  return (
    <PanelPage className="mx-auto max-w-6xl space-y-4 text-white">
      <header className="space-y-3">
        <h1 className="text-xl font-semibold">Gestão SaaS</h1>
        <SaasTabs />
      </header>
      {children}
    </PanelPage>
  );
}
