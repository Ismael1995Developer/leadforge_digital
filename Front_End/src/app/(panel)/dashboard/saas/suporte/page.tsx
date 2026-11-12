import { SaasAjudaEditor } from "@frontend/components/panel/saas/suporte/SaasAjudaEditor";
import { SaasSuporteView } from "@frontend/components/panel/saas/suporte/SaasSuporteView";

/** Guard e espaço: `saas/layout.tsx` (Master + 2FA + `showSaasAdmin`). */
export default function SaasSupportPage() {
  return (
    <div className="space-y-10">
      <SaasSuporteView />
      <SaasAjudaEditor />
    </div>
  );
}
