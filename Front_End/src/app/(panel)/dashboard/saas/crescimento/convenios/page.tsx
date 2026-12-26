import { ConvenioResultados } from "@frontend/components/panel/saas/convenios/ConvenioResultados";
import { SaasAdesoesSection } from "@frontend/components/panel/saas/convenios/SaasAdesoesSection";
import { SaasConveniosSection } from "@frontend/components/panel/saas/convenios/SaasConveniosSection";

/** Convênios do SaaS (Feature-078). Guard e espaço: `saas/layout.tsx`. */
export default function SaasAgreementsPage() {
  return (
    <div className="space-y-10">
      <ConvenioResultados />
      <SaasConveniosSection />
      <SaasAdesoesSection />
    </div>
  );
}
