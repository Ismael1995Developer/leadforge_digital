import { SaasCobrancasSection } from "@frontend/components/panel/saas/financeiro/SaasCobrancasSection";
import { SaasFinanceiroView } from "@frontend/components/panel/saas/financeiro/SaasFinanceiroView";

/** Guard e espaço: `saas/layout.tsx` (Master + 2FA + `showSaasAdmin`). */
export default function SaasFinancePage() {
  return (
    <div className="space-y-8">
      <SaasFinanceiroView />
      <SaasCobrancasSection />
    </div>
  );
}
