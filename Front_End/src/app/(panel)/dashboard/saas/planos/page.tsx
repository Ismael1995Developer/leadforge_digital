import { SaasCuponsSection } from "@frontend/components/panel/saas/planos/SaasCuponsSection";
import { SaasPlanosView } from "@frontend/components/panel/saas/planos/SaasPlanosView";

/** Guard e espaço: `saas/layout.tsx` (Master + 2FA + `showSaasAdmin`). */
export default function SaasPlansPage() {
  return (
    <div className="space-y-10">
      <SaasPlanosView />
      <SaasCuponsSection />
    </div>
  );
}
