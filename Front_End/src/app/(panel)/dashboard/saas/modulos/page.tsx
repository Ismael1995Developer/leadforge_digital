import { SaasModuloCadastro } from "@frontend/components/panel/saas/modulos/SaasModuloCadastro";
import { SaasModulosView } from "@frontend/components/panel/saas/modulos/SaasModulosView";

/** Guard e espaço: `saas/layout.tsx` (Master + 2FA + `showSaasAdmin`). */
export default function SaasModulosPage() {
  return (
    <div className="space-y-10">
      <SaasModuloCadastro />
      <SaasModulosView />
    </div>
  );
}
