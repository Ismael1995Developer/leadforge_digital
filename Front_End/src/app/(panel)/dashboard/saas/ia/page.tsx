import { SaasIaModelos } from "@frontend/components/panel/saas/ia/SaasIaModelos";
import { SaasIaRoteador } from "@frontend/components/panel/saas/ia/SaasIaRoteador";

/** Guard e espaço: `saas/layout.tsx` (Master + 2FA + `showSaasAdmin`). */
export default function SaasIaPage() {
  return (
    <div className="space-y-10">
      <SaasIaRoteador />
      <SaasIaModelos />
    </div>
  );
}
