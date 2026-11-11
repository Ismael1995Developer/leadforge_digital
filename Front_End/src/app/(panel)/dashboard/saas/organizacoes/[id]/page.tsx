import { SaasConsultaView } from "@frontend/components/panel/saas/SaasConsultaView";

/** Detalhe da organização. O direito é recalculado na API, não nesta página. */
export default async function SaasOrganizationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <SaasConsultaView organizationId={id} manage />;
}
