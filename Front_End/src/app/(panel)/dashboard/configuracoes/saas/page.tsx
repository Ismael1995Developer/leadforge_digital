import { requireMasterAdmin } from "@frontend/server/master-admin";
import { SaasConsultaView } from "@frontend/components/panel/saas/SaasConsultaView";

export const dynamic = "force-dynamic";

/**
 * Consulta do catálogo SaaS. `requireMasterAdmin()` é a autoridade: o card
 * em Configurações só esconde o link. Não há formulário de publicação.
 */
export default async function SaasCatalogPage() {
  await requireMasterAdmin();
  return (
    <SaasConsultaView basePath="/dashboard/configuracoes/saas" standalone />
  );
}
