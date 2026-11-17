import { SaasIndicacoesAdmin } from "@frontend/components/panel/saas/SaasIndicacoesAdmin";
import { SaasComissoesAfiliados } from "@frontend/components/panel/saas/SaasComissoesAfiliados";
import { SaasProgramasIndicacao } from "@frontend/components/panel/saas/SaasProgramasIndicacao";

export default function SaasReferralsPage() {
  return (
    <div className="space-y-10">
      <SaasProgramasIndicacao />
      <SaasIndicacoesAdmin />
      <SaasComissoesAfiliados />
    </div>
  );
}
