/**
 * Página pública: Client aprova ou solicita ajustes no planejamento.
 * Mostra o planejamento CONGELADO no envio (snapshot da revisão), com a
 * mesma hierarquia do e-mail. Token na URL; nunca logado.
 */

import type { Metadata } from "next";
import {
  getPlanningApprovalPreview,
  recordPlanningApprovalView,
} from "@backend/lib/planejamentos/planning-approval";
import { AprovarPlanejamentoForm } from "@website/components/public/planejamentos/AprovarPlanejamentoForm";
import { PlanningApprovalView } from "@website/components/public/planejamentos/PlanningApprovalView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Aprovação do planejamento",
  robots: { index: false, follow: false },
};

export default async function AprovarPlanejamentoPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const preview = await getPlanningApprovalPreview(token);
  // "Cliente visualizou" na tela do projeto (só a 1ª abertura de link válido).
  if (preview.state === "OPEN") await recordPlanningApprovalView(token);

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-8 font-sans text-slate-900 sm:py-12">
      <div className="mx-auto max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <header className="bg-[#0B1F66] px-6 py-5 text-white">
          <h1 className="text-xl font-bold">Aprovação do planejamento</h1>
          {preview.state === "OPEN" && (
            <p className="mt-1 text-sm opacity-90">{preview.brandName}</p>
          )}
        </header>
        <div className="px-5 py-6 sm:px-8">
          {preview.state === "OPEN" ? (
            <AprovarPlanejamentoForm
              token={token}
              revision={preview.document.revision}
              document={<PlanningApprovalView document={preview.document} />}
            />
          ) : (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Este link de aprovação é inválido, já foi utilizado ou expirou.
              Solicite um novo envio à equipe.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
