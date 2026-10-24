"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, Sparkles, X } from "lucide-react";
import * as api from "@backend/lib/planejamento-editorial/client";
import { applySeasonalToQuota } from "@backend/lib/planejamento-editorial/quota-consumption";
import {
  datasSazonaisSchema,
  estrategiaSchema,
  periodoContratoSchema,
  pilaresSchema,
  preferenciasSchema,
} from "@backend/lib/planejamento-editorial/validation";
import type {
  DatasSazonaisAnswers,
  EditorialPlanItemDraft,
  EstrategiaAnswers,
  PeriodoContratoAnswers,
  PilaresAnswers,
  PreferenciasAnswers,
  WizardRunSnapshot,
} from "@backend/lib/planejamento-editorial/types";
import { Step1PeriodoContrato } from "./steps/Step1PeriodoContrato";
import { Step2Estrategia } from "./steps/Step2Estrategia";
import { Step3Pilares } from "./steps/Step3Pilares";
import { Step4DatasSazonais } from "./steps/Step4DatasSazonais";
import { Step5PreferenciasCalendario } from "./steps/Step5PreferenciasCalendario";
import { Step6Revisao } from "./steps/Step6Revisao";
import { GerandoOverlay } from "./GerandoOverlay";
import { PreviewPlano } from "./PreviewPlano";

const GENERATE_TIMEOUT_MS = 150_000;
const STEP_TITLES = [
  "Período e contrato",
  "Estratégia",
  "Pilares de conteúdo",
  "Datas sazonais",
  "Preferências de calendário",
  "Revisão",
];

export interface GeneratedPlan {
  strategicSummary: string;
  items: EditorialPlanItemDraft[];
}

interface WizardShellProps {
  clientId: string;
  clientName: string;
  clientProfile: {
    segment?: string | null;
    city?: string | null;
    state?: string | null;
  };
  initialYear: number;
  initialMonth: number;
  /** Preenchido quando o wizard foi aberto a partir do diálogo de conflito. */
  confirmMode: "complementar" | "nova_versao" | "substituir";
  expectedCurrentPlanId: string | null;
  onClose: () => void;
  onConfirmed: (keptFromPreviousCount: number) => void;
}

type Phase = "wizard" | "gerando" | "erro" | "preview";

export function WizardShell({
  clientId,
  clientName,
  clientProfile,
  initialYear,
  initialMonth,
  confirmMode,
  expectedCurrentPlanId,
  onClose,
  onConfirmed,
}: WizardShellProps) {
  const [step, setStep] = useState(1);
  const [phase, setPhase] = useState<Phase>("wizard");
  const [genError, setGenError] = useState<string | null>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [generated, setGenerated] = useState<GeneratedPlan | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [periodo, setPeriodo] = useState<Partial<PeriodoContratoAnswers>>({
    year: initialYear,
    month: initialMonth,
  });
  const [estrategia, setEstrategia] = useState<Partial<EstrategiaAnswers>>({});
  const [pilares, setPilares] = useState<Partial<PilaresAnswers>>({});
  const [datasSazonais, setDatasSazonais] = useState<
    Partial<DatasSazonaisAnswers>
  >({
    selections: [],
    countsTowardQuota: true,
  });
  const [preferencias, setPreferencias] = useState<
    Partial<PreferenciasAnswers>
  >({});

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
      abortRef.current?.abort();
    };
  }, []);

  const patch = <T extends object>(
    setter: (fn: (prev: Partial<T>) => Partial<T>) => void,
    value: Partial<T>,
  ) => setter((prev) => ({ ...prev, ...value }));

  const stepValid: Record<number, boolean> = {
    1: periodoContratoSchema.safeParse(periodo).success,
    2: estrategiaSchema.safeParse(estrategia).success,
    3: pilaresSchema.safeParse(pilares).success,
    4: datasSazonaisSchema.safeParse(datasSazonais).success,
    5: preferenciasSchema.safeParse(preferencias).success,
  };

  const isDirty =
    step > 1 ||
    Boolean(periodo.channels?.length) ||
    Boolean(estrategia.objectives?.length) ||
    Boolean(pilares.distribution?.length);

  const requestClose = () => {
    if (isDirty && phase === "wizard") {
      setConfirmingClose(true);
      return;
    }
    onClose();
  };

  const goNext = () => setStep((s) => Math.min(s + 1, STEP_TITLES.length));
  const goBack = () => {
    if (step === 1) {
      requestClose();
      return;
    }
    setStep((s) => Math.max(s - 1, 1));
  };

  const buildRunSnapshot = (): WizardRunSnapshot => ({
    runAt: new Date().toISOString(),
    periodo: periodo as PeriodoContratoAnswers,
    estrategia: estrategia as EstrategiaAnswers,
    pilares: pilares as PilaresAnswers,
    datasSazonais: datasSazonais as DatasSazonaisAnswers,
    preferencias: preferencias as PreferenciasAnswers,
  });

  const runGenerate = async () => {
    setPhase("gerando");
    setGenError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    const timeout = setTimeout(() => controller.abort(), GENERATE_TIMEOUT_MS);

    try {
      const draft = await api.generatePlanDraft(
        clientId,
        {
          periodo: periodo as PeriodoContratoAnswers,
          estrategia: estrategia as EstrategiaAnswers,
          pilares: pilares as PilaresAnswers,
          datasSazonais: datasSazonais as DatasSazonaisAnswers,
          preferencias: preferencias as PreferenciasAnswers,
        },
        controller.signal,
      );

      const { items } = applySeasonalToQuota(
        draft.items,
        draft.quotas,
        datasSazonais.countsTowardQuota ?? true,
      );
      setGenerated({ strategicSummary: draft.strategicSummary, items });
      setPhase("preview");
    } catch (err) {
      const aborted = controller.signal.aborted;
      setGenError(
        aborted
          ? "A geração demorou mais do que o esperado. Tente novamente."
          : err instanceof api.PlanejamentoApiError
            ? err.message
            : "Não foi possível gerar o planejamento.",
      );
      setPhase("erro");
    } finally {
      clearTimeout(timeout);
    }
  };

  const title =
    phase === "preview"
      ? "Pré-visualização do planejamento"
      : phase === "gerando" || phase === "erro"
        ? "Gerando planejamento"
        : `Gerar planejamento · Etapa ${step} de ${STEP_TITLES.length} — ${STEP_TITLES[step - 1]}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm sm:p-8"
      onClick={requestClose}
    >
      <div
        className="my-auto flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-navy-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-400" />
            <div>
              <h2 className="text-lg font-bold text-white">{title}</h2>
              <p className="text-xs text-navy-100/40">{clientName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label="Fechar"
            className="rounded-lg p-1 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {phase === "wizard" && (
          <div className="h-1 w-full bg-white/5">
            <div
              className="h-1 bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all"
              style={{ width: `${(step / STEP_TITLES.length) * 100}%` }}
            />
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6">
          {confirmingClose ? (
            <div className="flex flex-col items-center gap-4 py-10 text-center">
              <p className="max-w-sm text-sm text-navy-100/70">
                Há informações preenchidas neste planejamento. Se sair agora,
                elas serão perdidas.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg bg-red-500/90 px-4 py-2 text-sm font-medium text-white hover:bg-red-500"
                >
                  Sair mesmo assim
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingClose(false)}
                  className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5 hover:text-white"
                >
                  Continuar editando
                </button>
              </div>
            </div>
          ) : phase === "gerando" || phase === "erro" ? (
            <GerandoOverlay
              status={phase === "erro" ? "error" : "loading"}
              errorMessage={genError ?? undefined}
              onRetry={runGenerate}
              onCancel={() => setPhase("wizard")}
            />
          ) : phase === "preview" && generated ? (
            <PreviewPlano
              clientId={clientId}
              year={(periodo.year as number) ?? initialYear}
              month={(periodo.month as number) ?? initialMonth}
              quotas={periodo.quotas!}
              strategicSummary={generated.strategicSummary}
              initialItems={generated.items}
              wizardContext={{
                estrategia,
                pilares,
                datasSazonais,
                preferencias,
              }}
              coexistenceRules={{
                allowStoryWithPost:
                  preferencias.allowPostAndStorySameDay ?? true,
                allowReelWithPost: preferencias.allowReelAndPostSameDay ?? true,
                reservedDates: preferencias.reservedDates ?? [],
              }}
              confirmMode={confirmMode}
              expectedCurrentPlanId={expectedCurrentPlanId}
              generationRun={
                buildRunSnapshot() as unknown as Record<string, unknown>
              }
              generationMode="AI"
              onCancel={() => setPhase("wizard")}
              onConfirmed={onConfirmed}
            />
          ) : (
            <>
              {step === 1 && (
                <Step1PeriodoContrato
                  clientId={clientId}
                  value={periodo}
                  onChange={(v) => patch(setPeriodo, v)}
                />
              )}
              {step === 2 && (
                <Step2Estrategia
                  value={estrategia}
                  onChange={(v) => patch(setEstrategia, v)}
                />
              )}
              {step === 3 && (
                <Step3Pilares
                  value={pilares}
                  onChange={(v) => patch(setPilares, v)}
                />
              )}
              {step === 4 && (
                <Step4DatasSazonais
                  year={(periodo.year as number) ?? initialYear}
                  month={(periodo.month as number) ?? initialMonth}
                  clientProfile={clientProfile}
                  estrategia={estrategia}
                  value={datasSazonais}
                  onChange={(v) => patch(setDatasSazonais, v)}
                />
              )}
              {step === 5 && (
                <Step5PreferenciasCalendario
                  value={preferencias}
                  onChange={(v) => patch(setPreferencias, v)}
                />
              )}
              {step === 6 && (
                <Step6Revisao
                  periodo={periodo}
                  estrategia={estrategia}
                  pilares={pilares}
                  datasSazonais={datasSazonais}
                  preferencias={preferencias}
                />
              )}
            </>
          )}
        </div>

        {phase === "wizard" && !confirmingClose && (
          <div className="flex items-center justify-between border-t border-white/10 px-6 py-4">
            <button
              type="button"
              onClick={goBack}
              className="flex items-center gap-1.5 rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
              {step === 1 ? "Cancelar" : "Voltar"}
            </button>
            {step < STEP_TITLES.length ? (
              <button
                type="button"
                onClick={goNext}
                disabled={!stepValid[step]}
                className="rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] active:scale-95 disabled:opacity-40 disabled:hover:scale-100"
              >
                Avançar
              </button>
            ) : (
              <button
                type="button"
                onClick={runGenerate}
                className="flex items-center gap-2 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] active:scale-95"
              >
                <Sparkles className="h-4 w-4" />
                Gerar planejamento
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
