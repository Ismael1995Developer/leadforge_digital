"use client";

import { useEffect, useState } from "react";
import { FileStack, ListChecks, Loader2, Sparkles } from "lucide-react";
import { Toast } from "@website/components/shared/Toast";
import * as api from "@backend/lib/planejamento-editorial/client";
import type {
  EditorialPlanDTO,
  PlanConflictInfo,
  PlanConflictResolution,
  WizardRunSnapshot,
} from "@backend/lib/planejamento-editorial/types";
import type { ManualWizardAnswersInput } from "@backend/lib/planejamento-editorial/manual-validation";
import type { CoexistenceRules } from "./PreviewPlano";
import { WizardShell } from "./WizardShell";
import { WizardShellManual } from "./WizardShellManual";
import { ConflitoPlanoDialog } from "./ConflitoPlanoDialog";
import { ExportarMaterialModal } from "./ExportarMaterialModal";
import { PreviewPlano } from "./PreviewPlano";

interface PlanejamentoButtonsProps {
  clientId: string;
  clientName: string;
  clientProfile: {
    segment?: string | null;
    city?: string | null;
    state?: string | null;
  };
  year: number;
  month: number;
  /** Chamado depois que um planejamento é salvo — o calendário precisa recarregar os posts do mês. */
  onPlanApplied: () => void;
}

type Engine = "AI" | "MANUAL_RULES";

type Mode =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "conflict"; conflict: PlanConflictInfo; engine: Engine }
  | {
      kind: "wizard";
      engine: Engine;
      confirmMode: "complementar" | "nova_versao" | "substituir";
      expectedCurrentPlanId: string | null;
    }
  | { kind: "abrindo"; plan: EditorialPlanDTO }
  | { kind: "exportar"; planId: string };

function lastRun(plan: EditorialPlanDTO): unknown {
  const params = plan as unknown as {
    generationParameters?: { runs?: unknown[] };
  };
  const runs = params.generationParameters?.runs;
  if (!Array.isArray(runs) || runs.length === 0) return null;
  return runs[runs.length - 1];
}

function extractLastRun(plan: EditorialPlanDTO): WizardRunSnapshot | null {
  if (plan.generationMode !== "AI") return null;
  return (lastRun(plan) as WizardRunSnapshot) ?? null;
}

function extractLastManualRun(
  plan: EditorialPlanDTO,
): ManualWizardAnswersInput | null {
  if (plan.generationMode !== "MANUAL_RULES") return null;
  return (lastRun(plan) as ManualWizardAnswersInput) ?? null;
}

/** Regras de coexistência do último run, na forma comum que `PreviewPlano` entende — funciona pros dois modos. */
function extractCoexistenceRules(
  plan: EditorialPlanDTO,
): CoexistenceRules | undefined {
  const ai = extractLastRun(plan);
  if (ai) {
    return {
      allowStoryWithPost: ai.preferencias.allowPostAndStorySameDay ?? true,
      allowReelWithPost: ai.preferencias.allowReelAndPostSameDay ?? true,
      reservedDates: ai.preferencias.reservedDates ?? [],
    };
  }
  const manual = extractLastManualRun(plan);
  if (manual) {
    return {
      allowStoryWithPost: manual.distribuicao.allowStoryWithPost,
      allowReelWithPost: manual.distribuicao.allowReelWithPost,
      reservedDates: manual.distribuicao.reservedDates,
    };
  }
  return undefined;
}

export function PlanejamentoButtons({
  clientId,
  clientName,
  clientProfile,
  year,
  month,
  onPlanApplied,
}: PlanejamentoButtonsProps) {
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const [currentPlan, setCurrentPlan] = useState<EditorialPlanDTO | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingStatus(true);
    api
      .fetchPlanejamentoStatus(clientId, year, month)
      .then((status) => active && setCurrentPlan(status.plan))
      .catch(() => active && setCurrentPlan(null))
      .finally(() => active && setLoadingStatus(false));
    return () => {
      active = false;
    };
  }, [clientId, year, month]);

  const refreshStatus = async () => {
    const status = await api
      .fetchPlanejamentoStatus(clientId, year, month)
      .catch(() => null);
    setCurrentPlan(status?.plan ?? null);
  };

  const handleGerarClick = async (engine: Engine) => {
    setMode({ kind: "checking" });
    try {
      const status = await api.fetchPlanejamentoStatus(clientId, year, month);
      if (status.plan) {
        setMode({
          kind: "conflict",
          engine,
          conflict: {
            existingPlanId: status.plan.id,
            existingVersion: status.plan.version,
            itemCount: status.plan.items.length,
            updatedAt: status.plan.updatedAt,
          },
        });
      } else {
        setMode({
          kind: "wizard",
          engine,
          confirmMode: "nova_versao",
          expectedCurrentPlanId: null,
        });
      }
    } catch {
      setMode({
        kind: "wizard",
        engine,
        confirmMode: "nova_versao",
        expectedCurrentPlanId: null,
      });
    }
  };

  const resolveConflict = async (
    resolution: PlanConflictResolution,
    conflict: PlanConflictInfo,
    engine: Engine,
  ) => {
    if (resolution === "cancelar") {
      setMode({ kind: "idle" });
      return;
    }
    if (resolution === "abrir_existente") {
      const plan = await api
        .fetchPlanById(clientId, conflict.existingPlanId)
        .catch(() => null);
      if (plan) setMode({ kind: "abrindo", plan });
      else setMode({ kind: "idle" });
      return;
    }
    setMode({
      kind: "wizard",
      engine,
      confirmMode: resolution as "complementar" | "nova_versao" | "substituir",
      expectedCurrentPlanId: conflict.existingPlanId,
    });
  };

  const close = () => setMode({ kind: "idle" });

  const onConfirmed = (keptFromPreviousCount: number) => {
    close();
    void refreshStatus();
    onPlanApplied();
    setToast(
      keptFromPreviousCount > 0
        ? `Planejamento salvo — ${keptFromPreviousCount} item(ns) já aprovados/publicados do plano anterior foram preservados.`
        : "Planejamento salvo com sucesso.",
    );
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => handleGerarClick("AI")}
          disabled={mode.kind === "checking"}
          className="flex items-center gap-2 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] active:scale-95 disabled:opacity-60"
        >
          {mode.kind === "checking" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
          Gerar com IA
        </button>
        <button
          type="button"
          onClick={() => handleGerarClick("MANUAL_RULES")}
          disabled={mode.kind === "checking"}
          title="Monte o planejamento utilizando quantidades, regras, temas e datas sazonais, sem consumir IA."
          className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-60"
        >
          <ListChecks className="h-4 w-4" />
          Criar sem IA
        </button>
        <button
          type="button"
          onClick={() =>
            currentPlan && setMode({ kind: "exportar", planId: currentPlan.id })
          }
          disabled={!currentPlan || loadingStatus}
          title={
            !currentPlan ? "Gere e salve um planejamento primeiro" : undefined
          }
          className="flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          <FileStack className="h-4 w-4" />
          Gerar material para o cliente
        </button>
      </div>

      {mode.kind === "conflict" && (
        <ConflitoPlanoDialog
          year={year}
          month={month}
          conflict={mode.conflict}
          onResolve={(resolution) =>
            resolveConflict(resolution, mode.conflict, mode.engine)
          }
          onClose={close}
        />
      )}

      {mode.kind === "wizard" && mode.engine === "AI" && (
        <WizardShell
          clientId={clientId}
          clientName={clientName}
          clientProfile={clientProfile}
          initialYear={year}
          initialMonth={month}
          confirmMode={mode.confirmMode}
          expectedCurrentPlanId={mode.expectedCurrentPlanId}
          onClose={close}
          onConfirmed={onConfirmed}
        />
      )}

      {mode.kind === "wizard" && mode.engine === "MANUAL_RULES" && (
        <WizardShellManual
          clientId={clientId}
          clientName={clientName}
          clientProfile={clientProfile}
          initialYear={year}
          initialMonth={month}
          confirmMode={mode.confirmMode}
          expectedCurrentPlanId={mode.expectedCurrentPlanId}
          onClose={close}
          onConfirmed={onConfirmed}
        />
      )}

      {mode.kind === "abrindo" && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm sm:p-8"
          onClick={close}
        >
          <div
            className="my-auto w-full max-w-4xl rounded-2xl border border-white/10 bg-navy-900 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="mb-4 text-lg font-bold text-white">
              Planejamento existente
            </h2>
            <PreviewPlano
              clientId={clientId}
              year={mode.plan.year}
              month={mode.plan.month}
              quotas={mode.plan.quotas}
              strategicSummary={mode.plan.strategicSummary ?? ""}
              initialItems={mode.plan.items}
              generationMode={mode.plan.generationMode}
              wizardContext={extractLastRun(mode.plan) ?? undefined}
              coexistenceRules={extractCoexistenceRules(mode.plan)}
              confirmMode="complementar"
              expectedCurrentPlanId={mode.plan.id}
              generationRun={
                ((extractLastRun(mode.plan) ??
                  extractLastManualRun(mode.plan)) as unknown as Record<
                  string,
                  unknown
                >) ?? {
                  runAt: new Date().toISOString(),
                }
              }
              onRecalculateManual={
                mode.plan.generationMode === "MANUAL_RULES"
                  ? async () => {
                      const answers = extractLastManualRun(mode.plan);
                      if (!answers) {
                        throw new api.PlanejamentoApiError(
                          "Não encontramos as respostas originais deste planejamento pra recalcular.",
                          409,
                        );
                      }
                      const result = await api.generateManualPlanDraft(
                        clientId,
                        answers,
                      );
                      if (!result.ok) {
                        throw new api.PlanejamentoApiError(
                          result.conflict.message,
                          409,
                        );
                      }
                      return result.items;
                    }
                  : undefined
              }
              onCancel={close}
              onConfirmed={onConfirmed}
            />
          </div>
        </div>
      )}

      {mode.kind === "exportar" && (
        <ExportarMaterialModal
          clientId={clientId}
          planId={mode.planId}
          onClose={close}
        />
      )}

      {toast && (
        <Toast message={toast} type="success" onClose={() => setToast(null)} />
      )}
    </>
  );
}
