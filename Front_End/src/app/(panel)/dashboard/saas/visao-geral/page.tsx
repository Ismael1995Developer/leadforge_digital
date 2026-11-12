import { SaasResumoView } from "@frontend/components/panel/saas/SaasResumoView";
import { SaasRiscoLista } from "@frontend/components/panel/saas/SaasRiscoLista";

/** Guard e espaço: `saas/layout.tsx` (Master + 2FA + `showSaasAdmin`). */
export default function SaasOverviewPage() {
  return (
    <div className="space-y-10">
      <SaasResumoView />
      <SaasRiscoLista />
    </div>
  );
}
