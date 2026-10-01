/**
 * Página pública: Client aprova ou solicita ajustes no planejamento.
 * Mostra a estimativa CONGELADA no envio (snapshot da revisão), a mesma do
 * e-mail. Token na URL; nunca logado.
 */

import type { Metadata } from "next";
import { getPlanningApprovalPreview } from "@/lib/planejamentos/planning-approval";
import { AprovarPlanejamentoForm } from "@/components/public/planejamentos/AprovarPlanejamentoForm";
import { PlanningEstimateSummary } from "@/components/public/planejamentos/PlanningEstimateSummary";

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

  return (
    <main className="mx-auto min-h-screen max-w-lg px-4 py-16 font-sans text-slate-900">
      <h1 className="text-2xl font-semibold tracking-tight">
        Aprovação do planejamento
      </h1>
      {preview.state === "OPEN" ? (
        <>
          <p className="mt-2 text-sm text-slate-600">
            Revise o planejamento técnico de{" "}
            <strong>{preview.projectName}</strong> ({preview.brandName}, rev.{" "}
            {preview.revision}) e escolha uma opção abaixo.
          </p>
          {preview.estimate && (
            <PlanningEstimateSummary estimate={preview.estimate} />
          )}
          <AprovarPlanejamentoForm token={token} />
        </>
      ) : (
        <p className="mt-8 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Este link de aprovação é inválido, já foi utilizado ou expirou.
          Solicite um novo envio à equipe.
        </p>
      )}
    </main>
  );
}
