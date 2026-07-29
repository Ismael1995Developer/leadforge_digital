"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, Sparkles, X } from "lucide-react";
import * as api from "@/lib/planejamento-editorial/client";
import {
  manualDatasSazonaisSchema,
  manualDistribuicaoSchema,
  manualObjetivosPilaresSchema,
  manualPeriodoSchema,
  manualQuotasSchema,
  manualTemasSchema,
} from "@/lib/planejamento-editorial/manual-validation";
import type {
  ManualDistribuicaoAnswers,
  ManualObjetivosPilaresAnswers,
  ManualPeriodoAnswers,
  ManualTemasAnswers,
  DistributionConflict,
  ConflictRelaxationOption,
} from "@/lib/planejamento-editorial/manual-types";
import type {
  ContentQuotas,
  DatasSazonaisAnswers,
  EditorialPlanItemDraft,
} from "@/lib/planejamento-editorial/types";
import { Step1Periodo } from "./steps-manual/Step1Periodo";
import { Step2Quantidades } from "./steps-manual/Step2Quantidades";
import { Step3ObjetivosPilares } from "./steps-manual/Step3ObjetivosPilares";
import { Step4Temas } from "./steps-manual/Step4Temas";
import { Step4DatasSazonais } from "./steps/Step4DatasSazonais";
import { Step6RegrasDistribuicao } from "./steps-manual/Step6RegrasDistribuicao";
import { GerandoOverlay } from "./GerandoOverlay";
import { PreviewPlano } from "./PreviewPlano";
import { ConflitoDistribuicaoDialog } from "./ConflitoDistribuicaoDialog";

const STEP_TITLES = [
  "Período",
  "Quantidades contratadas",
  "Objetivos e pilares",
  "Temas do mês",
  "Datas sazonais",
  "Regras de distribuição",
];

type ManualQuotasState = Partial<ContentQuotas & { manuallyAdjusted: boolean }>;

interface WizardShellManualProps {
  clientId: string;
  clientName: string;
  clientProfile: {
    segment?: string | null;
    city?: string | null;
    state?: string | null;
  };
  initialYear: number;
  initialMonth: number;
  confirmMode: "complementar" | "nova_versao" | "substituir";
  expectedCurrentPlanId: string | null;
  onClose: () => void;
  onConfirmed: (keptFromPreviousCount: number) => void;
}

type Phase = "wizard" | "montando" | "erro" | "conflito" | "preview";

export function WizardShellManual({
  clientId,
  clientName,
  clientProfile,
  initialYear,
  initialMonth,
  confirmMode,
  expectedCurrentPlanId,
  onClose,
  onConfirmed,
}: WizardShellManualProps) {
  const [step, setStep] = useState(1);
  const [phase, setPhase] = useState<Phase>("wizard");
  const [genError, setGenError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<DistributionConflict | null>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [generated, setGenerated] = useState<{
    items: EditorialPlanItemDraft[];
    strategicSummary: string;
  } | null>(null);

  const getInitialPeriodDates = () => {
    const start = `${initialYear}-${String(initialMonth).padStart(2, "0")}-01`;
    const lastDay = new Date(initialYear, initialMonth, 0).getDate();
    const end = `${initialYear}-${String(initialMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    return { start, end };
  };

  const { start: initialStart, end: initialEnd } = getInitialPeriodDates();

  const [periodo, setPeriodo] = useState<Partial<ManualPeriodoAnswers>>({
    year: initialYear,
    month: initialMonth,
    periodStart: initialStart,
    periodEnd: initialEnd,
    timezone: "America/Sao_Paulo",
  });
  const [quotas, setQuotas] = useState<ManualQuotasState>({});
  const [objetivosPilares, setObjetivosPilares] = useState<
    Partial<ManualObjetivosPilaresAnswers>
  >({});
  const [temas, setTemas] = useState<Partial<ManualTemasAnswers>>({
    themes: [],
  });
  const [datasSazonais, setDatasSazonais] = useState<
    Partial<DatasSazonaisAnswers>
  >({
    selections: [],
    countsTowardQuota: true,
  });
  const [distribuicao, setDistribuicao] = useState<
    Partial<ManualDistribuicaoAnswers>
  >({
    maxPerDay: 1,
    minIntervalPostsDays: 1,
    minIntervalReelsDays: 2,
    allowStoryWithPost: true,
    allowReelWithPost: true,
    evenDistribution: true,
    allowWeekends: false,
    blockedDates: [],
    reservedDates: [],
  });

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  const patch = <T extends object>(
    setter: (fn: (prev: Partial<T>) => Partial<T>) => void,
    value: Partial<T>,
  ) => setter((prev) => ({ ...prev, ...value }));

  const stepValid: Record<number, boolean> = {
    1: manualPeriodoSchema.safeParse(periodo).success,
    2: manualQuotasSchema.safeParse(quotas).success,
    3: manualObjetivosPilaresSchema.safeParse(objetivosPilares).success,
    4: manualTemasSchema.safeParse(temas).success,
    5: manualDatasSazonaisSchema.safeParse(datasSazonais).success,
    6: manualDistribuicaoSchema.safeParse(distribuicao).success,
  };

  const isDirty =
    step > 1 ||
    Boolean(objetivosPilares.objectives?.length) ||
    Boolean(temas.themes?.length);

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

  const buildAnswers = () => ({
    periodo: periodo as ManualPeriodoAnswers,
    quotas: {
      ...quotas,
      manuallyAdjusted: quotas.manuallyAdjusted ?? false,
    } as ManualQuotasState & {
      manuallyAdjusted: boolean;
    },
    objetivosPilares: objetivosPilares as ManualObjetivosPilaresAnswers,
    temas: temas as ManualTemasAnswers,
    datasSazonais: datasSazonais as DatasSazonaisAnswers,
    distribuicao: distribuicao as ManualDistribuicaoAnswers,
  });

  const runBuild = async () => {
    setPhase("montando");
    setGenError(null);
    setConflict(null);
    try {
      const answers = buildAnswers();
      const result = await api.generateManualPlanDraft(clientId, {
        periodo: answers.periodo,
        quotas: answers.quotas as never,
        objetivosPilares: answers.objetivosPilares,
        temas: answers.temas,
        datasSazonais: answers.datasSazonais as never,
        distribuicao: answers.distribuicao,
      });

      if (!result.ok) {
        setConflict(result.conflict);
        setPhase("conflito");
        return;
      }
      setGenerated({
        items: result.items,
        strategicSummary: result.strategicSummary,
      });
      setPhase("preview");
    } catch (err) {
      setGenError(
        err instanceof api.PlanejamentoApiError
          ? err.message
          : "Não foi possível montar o planejamento.",
      );
      setPhase("erro");
    }
  };

  const applyRelaxation = (option: ConflictRelaxationOption) => {
    switch (option) {
      case "allow_multiple_per_day":
        setDistribuicao((prev) => ({
          ...prev,
          maxPerDay: (prev.maxPerDay ?? 1) + 1,
        }));
        void runBuild();
        return;
      case "reduce_interval":
        setDistribuicao((prev) => ({
          ...prev,
          minIntervalPostsDays: Math.max(
            0,
            (prev.minIntervalPostsDays ?? 1) - 1,
          ),
          minIntervalReelsDays: Math.max(
            0,
            (prev.minIntervalReelsDays ?? 2) - 1,
          ),
        }));
        void runBuild();
        return;
      case "allow_weekends":
        setDistribuicao((prev) => ({ ...prev, allowWeekends: true }));
        void runBuild();
        return;
      case "extend_period":
        setConflict(null);
        setPhase("wizard");
        setStep(1);
        return;
      case "review_quantities":
        setConflict(null);
        setPhase("wizard");
        setStep(2);
        return;
      case "cancelar":
        setConflict(null);
        setPhase("wizard");
        return;
    }
  };

  const title =
    phase === "preview"
      ? "Pré-visualização do planejamento"
      : phase === "montando" || phase === "erro" || phase === "conflito"
        ? "Montando planejamento"
        : `Criar sem IA · Etapa ${step} de ${STEP_TITLES.length} — ${STEP_TITLES[step - 1]}`;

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
            <Sparkles className="h-5 w-5 text-cyan-400" />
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

        {phase === "wizard" && !confirmingClose && (
          <div className="border-b border-white/10 bg-cyan-400/5 px-6 py-3 text-xs text-navy-100/60">
            Este planejamento será organizado automaticamente por regras, sem
            utilização de inteligência artificial. Você poderá revisar e editar
            todo o conteúdo antes de salvar.
          </div>
        )}

        {phase === "wizard" && (
          <div className="h-1 w-full bg-white/5">
            <div
              className="h-1 bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all"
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
          ) : phase === "montando" ? (
            <GerandoOverlay
              status="loading"
              messages={[
                "Analisando contrato...",
                "Verificando datas sazonais...",
                "Distribuindo os conteúdos...",
                "Aplicando regras de distribuição...",
                "Montando o calendário...",
                "Preparando a pré-visualização...",
              ]}
              onRetry={runBuild}
              onCancel={() => setPhase("wizard")}
            />
          ) : phase === "erro" ? (
            <GerandoOverlay
              status="error"
              errorMessage={genError ?? undefined}
              onRetry={runBuild}
              onCancel={() => setPhase("wizard")}
            />
          ) : phase === "conflito" && conflict ? (
            <ConflitoDistribuicaoDialog
              conflict={conflict}
              onSelect={applyRelaxation}
            />
          ) : phase === "preview" && generated ? (
            <PreviewPlano
              clientId={clientId}
              year={(periodo.year as number) ?? initialYear}
              month={(periodo.month as number) ?? initialMonth}
              quotas={quotas as ContentQuotas}
              strategicSummary={generated.strategicSummary}
              initialItems={generated.items}
              generationMode="MANUAL_RULES"
              coexistenceRules={{
                allowStoryWithPost: distribuicao.allowStoryWithPost ?? true,
                allowReelWithPost: distribuicao.allowReelWithPost ?? true,
                reservedDates: distribuicao.reservedDates ?? [],
              }}
              confirmMode={confirmMode}
              expectedCurrentPlanId={expectedCurrentPlanId}
              generationRun={
                buildAnswers() as unknown as Record<string, unknown>
              }
              onRecalculateManual={async () => {
                const answers = buildAnswers();
                const result = await api.generateManualPlanDraft(clientId, {
                  periodo: answers.periodo,
                  quotas: answers.quotas as never,
                  objetivosPilares: answers.objetivosPilares,
                  temas: answers.temas,
                  datasSazonais: answers.datasSazonais as never,
                  distribuicao: answers.distribuicao,
                });
                if (!result.ok) {
                  throw new api.PlanejamentoApiError(
                    result.conflict.message,
                    409,
                  );
                }
                return result.items;
              }}
              onCancel={() => setPhase("wizard")}
              onConfirmed={onConfirmed}
            />
          ) : (
            <>
              {step === 1 && (
                <Step1Periodo
                  value={periodo}
                  onChange={(v) => patch(setPeriodo, v)}
                />
              )}
              {step === 2 && (
                <Step2Quantidades
                  clientId={clientId}
                  year={(periodo.year as number) ?? initialYear}
                  month={(periodo.month as number) ?? initialMonth}
                  value={quotas}
                  onChange={(v) => patch(setQuotas, v)}
                />
              )}
              {step === 3 && (
                <Step3ObjetivosPilares
                  value={objetivosPilares}
                  onChange={(v) => patch(setObjetivosPilares, v)}
                />
              )}
              {step === 4 && (
                <Step4Temas
                  value={temas}
                  pillars={(objetivosPilares.pillars ?? []).map(
                    (p) => p.pillar,
                  )}
                  onChange={(v) => patch(setTemas, v)}
                />
              )}
              {step === 5 && (
                <Step4DatasSazonais
                  year={(periodo.year as number) ?? initialYear}
                  month={(periodo.month as number) ?? initialMonth}
                  clientProfile={clientProfile}
                  estrategia={{
                    primaryObjective: objetivosPilares.primaryObjective,
                  }}
                  value={datasSazonais}
                  onChange={(v) => patch(setDatasSazonais, v)}
                />
              )}
              {step === 6 && (
                <Step6RegrasDistribuicao
                  value={distribuicao}
                  onChange={(v) => patch(setDistribuicao, v)}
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
                className="rounded-lg bg-gradient-to-br from-cyan-500 to-emerald-500 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] active:scale-95 disabled:opacity-40 disabled:hover:scale-100"
              >
                Avançar
              </button>
            ) : (
              <button
                type="button"
                onClick={runBuild}
                disabled={!stepValid[6]}
                className="flex items-center gap-2 rounded-lg bg-gradient-to-br from-cyan-500 to-emerald-500 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] active:scale-95 disabled:opacity-40"
              >
                Montar planejamento
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
