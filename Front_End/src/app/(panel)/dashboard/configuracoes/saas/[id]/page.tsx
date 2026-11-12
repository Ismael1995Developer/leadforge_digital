import { requireMasterAdmin } from "@frontend/server/master-admin";
import { SaasConsultaView } from "@frontend/components/panel/saas/SaasConsultaView";

export const dynamic = "force-dynamic";

/** Detalhe da organização. O direito é recalculado na API, não nesta página. */
export default async function SaasOrganizationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireMasterAdmin();
  const { id } = await params;
  return (
    <SaasConsultaView
      organizationId={id}
      basePath="/dashboard/configuracoes/saas"
      standalone
    />
  );
}
