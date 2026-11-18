import { SaasIndicacoesAdmin } from "@frontend/components/panel/saas/SaasIndicacoesAdmin";
import { SaasProgramasIndicacao } from "@frontend/components/panel/saas/SaasProgramasIndicacao";

export default function SaasReferralsPage() {
  return (
    <div className="space-y-10">
      <SaasProgramasIndicacao />
      <SaasIndicacoesAdmin />
    </div>
  );
}
