import { SaasIndicacoesAdmin } from "@frontend/components/panel/saas/SaasIndicacoesAdmin";
import { SaasProgramasIndicacao } from "@frontend/components/panel/saas/SaasProgramasIndicacao";
import { SaasIdeiasModeracao } from "@frontend/components/panel/saas/SaasIdeiasModeracao";

/** Guard e espaço: `saas/layout.tsx` (Master + 2FA + `showSaasAdmin`). */
export default function SaasGrowthPage() {
  return (
    <div className="space-y-10">
      <SaasProgramasIndicacao />
      <SaasIndicacoesAdmin />
      <SaasIdeiasModeracao />
    </div>
  );
}
