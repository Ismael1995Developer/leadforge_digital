"use client";

import { useState, type ReactNode } from "react";
import type { ProjectPlanStageCode } from "@prisma/client";
import {
  PLANNING_APPROVAL_CTA,
  PLANNING_APPROVAL_CTA_HELPER,
} from "@backend/lib/planejamentos/planning-approval-document";
import { ProjectStagesSection } from "./PlanningApprovalView";

type Outcome =
  | { decision: "APPROVE"; currentStage: ProjectPlanStageCode }
  | { decision: "REQUEST_CHANGES" };

/**
 * Aprovar / solicitar ajustes — token vem da página, nunca de log. Depois da
 * resposta, o planejamento sai de cena: o link é de uso único e a aprovação
 * já moveu o projeto para a etapa seguinte no servidor.
 */
export function AprovarPlanejamentoForm({
  token,
  revision,
  document,
}: {
  token: string;
  revision: number;
  /** Planejamento congelado (renderizado no servidor). */
  document: ReactNode;
}) {
  const [comment, setComment] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function respond(decision: "APPROVE" | "REQUEST_CHANGES") {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/aprovar-planejamento", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token,
          decision,
          ...(decision === "REQUEST_CHANGES"
            ? { comment: comment.trim() }
            : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Não foi possível registrar a resposta.");
        return;
      }
      setOutcome(
        decision === "APPROVE"
          ? {
              decision,
              currentStage: json?.currentStage ?? "DEVELOPMENT",
            }
          : { decision },
      );
    } catch {
      setError("Falha de conexão.");
    } finally {
      setBusy(false);
    }
  }

  if (outcome) {
    const approved = outcome.decision === "APPROVE";
    return (
      <>
        <div
          role="status"
          className={`rounded-xl border p-5 ${
            approved
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-sky-200 bg-sky-50 text-sky-900"
          }`}
        >
          <h2 className="text-lg font-bold">
            {approved
              ? "Planejamento aprovado"
              : "Solicitação de ajustes registrada"}
          </h2>
          <p className="mt-1 text-sm">
            {approved
              ? "O projeto foi liberado e entrou na etapa de Desenvolvimento."
              : "O projeto continua em Planejamento. A equipe vai revisar e enviar uma nova versão para aprovação."}
          </p>
        </div>
        <ProjectStagesSection
          current={approved ? outcome.currentStage : "PLANNING"}
        />
      </>
    );
  }

  return (
    <>
      {document}
      <section className="mt-10 border-t border-slate-200 pt-6">
        <h2 className="text-lg font-bold text-[#0B1F66]">
          {PLANNING_APPROVAL_CTA}
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          {PLANNING_APPROVAL_CTA_HELPER}
        </p>
        <div className="mt-8 space-y-4">
          <label className="block text-sm font-medium">
            Comentário (obrigatório para solicitar ajustes)
            <textarea
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              rows={4}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={4000}
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => respond("APPROVE")}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Aprovar planejamento
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => respond("REQUEST_CHANGES")}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              Solicitar ajustes
            </button>
          </div>
        </div>
        <p className="mt-6 text-xs text-slate-500">
          Revisão {revision}. Link pessoal e de uso único.
        </p>
      </section>
    </>
  );
}
