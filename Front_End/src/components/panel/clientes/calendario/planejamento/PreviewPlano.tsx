"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import * as api from "@backend/lib/planejamento-editorial/client";
import { checkQuotaAfterEdits } from "@backend/lib/planejamento-editorial/quota-resolution";
import { FORMAT_LABELS } from "@backend/lib/planejamento-editorial/types";
import type {
  ContentQuotas,
  DatasSazonaisAnswers,
  EditorialPlanItemDraft,
  EditorialPlanItemFormat,
  EstrategiaAnswers,
  PilaresAnswers,
  PreferenciasAnswers,
} from "@backend/lib/planejamento-editorial/types";
import { PreviewItemEditor } from "./PreviewItemEditor";

/** Só usado quando `generationMode === "AI"` (regenerar por item/semana/tudo chama o motor de IA com este contexto). */
interface WizardContext {
  estrategia: Partial<EstrategiaAnswers>;
  pilares: Partial<PilaresAnswers>;
  datasSazonais: Partial<DatasSazonaisAnswers>;
  preferencias: Partial<PreferenciasAnswers>;
}

/**
 * Regras de coexistência/conflito — forma comum aos dois modos (o wizard de
 * IA guarda isso em `preferencias.allowPostAndStorySameDay`/etc., o sem IA em
 * `distribuicao.allowStoryWithPost`/etc.; nomes diferentes, mesmo
 * significado). Normalizado aqui pra `PreviewPlano` checar conflito sem
 * precisar saber qual wizard originou o plano.
 */
export interface CoexistenceRules {
  allowStoryWithPost: boolean;
  allowReelWithPost: boolean;
  reservedDates: string[];
}

const DEFAULT_COEXISTENCE_RULES: CoexistenceRules = {
  allowStoryWithPost: true,
  allowReelWithPost: true,
  reservedDates: [],
};

interface PreviewPlanoProps {
  clientId: string;
  year: number;
  month: number;
  quotas: ContentQuotas;
  strategicSummary: string;
  initialItems: EditorialPlanItemDraft[];
  /** Só obrigatório de fato quando `generationMode === "AI"`. */
  wizardContext?: WizardContext;
  coexistenceRules?: CoexistenceRules;
  confirmMode: "complementar" | "nova_versao" | "substituir";
  expectedCurrentPlanId: string | null;
  /** Snapshot das respostas do wizard (IA ou sem IA) — opaco aqui, só repassado ao confirmar. */
  generationRun: Record<string, unknown>;
  /** AI = regenerar chama o motor de IA (por item/semana/tudo); MANUAL_RULES
   *  = um único "Recalcular planejamento" reexecuta o motor determinístico. */
  generationMode: "AI" | "MANUAL_RULES";
  /** Obrigatório quando `generationMode === "MANUAL_RULES"` — reexecuta `buildManualPlan` com as mesmas respostas e devolve os novos itens. */
  onRecalculateManual?: () => Promise<EditorialPlanItemDraft[]>;
  onCancel: () => void;
  onConfirmed: (keptFromPreviousCount: number) => void;
}

const FORMAT_DOT: Record<EditorialPlanItemFormat, string> = {
  POST_FEED: "bg-cyan-400",
  CARROSSEL: "bg-violet-400",
  REELS: "bg-pink-400",
  STORY: "bg-amber-400",
};

function formatDatePt(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
}

/** Segunda-feira da semana da data informada (ISO yyyy-mm-dd, semana começando domingo neste app). */
function weekRangeOf(iso: string): { start: string; end: string } {
  const d = new Date(`${iso}T00:00:00`);
  const start = new Date(d);
  start.setDate(d.getDate() - d.getDay());
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const fmt = (x: Date) =>
    `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  return { start: fmt(start), end: fmt(end) };
}

export function PreviewPlano({
  clientId,
  year,
  month,
  quotas,
  strategicSummary,
  initialItems,
  wizardContext,
  coexistenceRules = DEFAULT_COEXISTENCE_RULES,
  confirmMode,
  expectedCurrentPlanId,
  generationRun,
  generationMode,
  onRecalculateManual,
  onCancel,
  onConfirmed,
}: PreviewPlanoProps) {
  const [items, setItems] = useState<EditorialPlanItemDraft[]>(initialItems);
  const isManual = generationMode === "MANUAL_RULES";
  const [editing, setEditing] = useState<{
    index: number | null;
    open: boolean;
  }>({
    index: null,
    open: false,
  });
  const [regeneratingKey, setRegeneratingKey] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const counts = useMemo(
    () => ({
      posts: items.filter((i) => i.format === "POST_FEED").length,
      carousels: items.filter((i) => i.format === "CARROSSEL").length,
      reels: items.filter((i) => i.format === "REELS").length,
      stories: items.filter((i) => i.format === "STORY").length,
    }),
    [items],
  );

  const quotaWarnings = useMemo(
    () => checkQuotaAfterEdits(items, quotas),
    [items, quotas],
  );

  const pendingCount = items.filter(
    (i) => i.status === "PENDENTE_CONTEUDO",
  ).length;

  const conflicts = useMemo(() => {
    const byDate = new Map<string, EditorialPlanItemDraft[]>();
    for (const item of items) {
      const list = byDate.get(item.date) ?? [];
      list.push(item);
      byDate.set(item.date, list);
    }
    const alerts: string[] = [];
    const allowPostStory = coexistenceRules.allowStoryWithPost;
    const allowReelPost = coexistenceRules.allowReelWithPost;
    const reserved = new Set(coexistenceRules.reservedDates);

    for (const [date, dayItems] of byDate) {
      const hasPost = dayItems.some(
        (i) => i.format === "POST_FEED" || i.format === "CARROSSEL",
      );
      const hasStory = dayItems.some((i) => i.format === "STORY");
      const hasReel = dayItems.some((i) => i.format === "REELS");
      if (!allowPostStory && hasPost && hasStory) {
        alerts.push(
          `${formatDatePt(date)}: Post e Story no mesmo dia (preferência era evitar).`,
        );
      }
      if (!allowReelPost && hasReel && hasPost) {
        alerts.push(
          `${formatDatePt(date)}: Reel e Post no mesmo dia (preferência era evitar).`,
        );
      }
      if (reserved.has(date)) {
        alerts.push(
          `${formatDatePt(date)}: data marcada como reservada, mas tem conteúdo agendado.`,
        );
      }
    }
    return alerts;
  }, [items, coexistenceRules]);

  const seasonalUsed = items.filter((i) => i.seasonalDateName);

  const openEditor = (index: number | null) =>
    setEditing({ index, open: true });
  const closeEditor = () => setEditing({ index: null, open: false });

  const saveItem = (item: EditorialPlanItemDraft) => {
    setItems((prev) => {
      if (editing.index === null)
        return [
          ...prev,
          { ...item, manuallyAdded: true, position: prev.length },
        ];
      return prev.map((it, i) => (i === editing.index ? item : it));
    });
    closeEditor();
  };

  const deleteItem = (index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  async function regenerate(
    targetItems: EditorialPlanItemDraft[],
    key: string,
  ) {
    // Só chamado pelos botões de regenerar, sempre ocultos em modo manual —
    // wizardContext é garantido pelo caminho de IA, mas o guard protege contra
    // uso incorreto do componente.
    if (!wizardContext) return;
    setRegeneratingKey(key);
    setError(null);
    try {
      const byFormat: Record<EditorialPlanItemFormat, number> = {
        POST_FEED: 0,
        CARROSSEL: 0,
        REELS: 0,
        STORY: 0,
      };
      for (const item of targetItems) byFormat[item.format] += 1;

      const draft = await api.generatePlanDraft(clientId, {
        periodo: {
          year,
          month,
          channels: [],
          quotas: {
            posts: byFormat.POST_FEED,
            carousels: byFormat.CARROSSEL,
            reels: byFormat.REELS,
            stories: byFormat.STORY,
            storiesMode: quotas.storiesMode,
            storiesPerSequence: quotas.storiesPerSequence,
            source: quotas.source,
          },
        },
        estrategia: wizardContext.estrategia as EstrategiaAnswers,
        pilares: wizardContext.pilares as PilaresAnswers,
        datasSazonais: wizardContext.datasSazonais as DatasSazonaisAnswers,
        preferencias: wizardContext.preferencias as PreferenciasAnswers,
      });

      // Casa os novos itens gerados com os antigos (mesmo formato, na ordem),
      // preservando data/hora/vínculo sazonal originais — regenerar é sobre
      // refrescar a ideia criativa, não reorganizar o calendário.
      const pools: Record<EditorialPlanItemFormat, EditorialPlanItemDraft[]> = {
        POST_FEED: draft.items.filter((i) => i.format === "POST_FEED"),
        CARROSSEL: draft.items.filter((i) => i.format === "CARROSSEL"),
        REELS: draft.items.filter((i) => i.format === "REELS"),
        STORY: draft.items.filter((i) => i.format === "STORY"),
      };

      const replacementByOriginal = new Map<
        EditorialPlanItemDraft,
        EditorialPlanItemDraft
      >();
      for (const original of targetItems) {
        const pool = pools[original.format];
        const next = pool.shift();
        if (next) {
          replacementByOriginal.set(original, {
            ...next,
            date: original.date,
            time: original.time,
            seasonalDateId: original.seasonalDateId,
            seasonalDateName: original.seasonalDateName,
            isContracted: original.isContracted,
            manuallyAdded: original.manuallyAdded,
            position: original.position,
          });
        }
      }

      setItems((prev) => prev.map((it) => replacementByOriginal.get(it) ?? it));
    } catch (err) {
      setError(
        err instanceof api.PlanejamentoApiError
          ? err.message
          : "Não foi possível regenerar. Tente novamente.",
      );
    } finally {
      setRegeneratingKey(null);
    }
  }

  const regenerateAll = () => regenerate(items, "all");
  const regenerateWeek = (dateInWeek: string) => {
    const { start, end } = weekRangeOf(dateInWeek);
    const weekItems = items.filter((i) => i.date >= start && i.date <= end);
    regenerate(weekItems, `week:${start}`);
  };
  const regenerateOne = (item: EditorialPlanItemDraft, index: number) =>
    regenerate([item], `item:${index}`);

  /** "Recalcular planejamento" (modo sem IA) — reexecuta o motor determinístico, nunca chama IA. */
  const doRecalculateManual = async () => {
    if (!onRecalculateManual) return;
    setRegeneratingKey("manual-recalculate");
    setError(null);
    try {
      const nextItems = await onRecalculateManual();
      setItems(nextItems);
    } catch (err) {
      setError(
        err instanceof api.PlanejamentoApiError
          ? err.message
          : "Não foi possível recalcular o planejamento. Tente novamente.",
      );
    } finally {
      setRegeneratingKey(null);
    }
  };

  const doConfirm = async () => {
    setConfirming(true);
    setError(null);
    try {
      const result = await api.confirmPlan(clientId, {
        year,
        month,
        generationMode,
        quotas,
        generationRun,
        strategicSummary,
        mode: confirmMode,
        expectedCurrentPlanId,
        items: items.map((item, index) => ({ ...item, position: index })),
      });
      onConfirmed(result.keptFromPreviousCount);
    } catch (err) {
      setError(
        err instanceof api.PlanejamentoApiError
          ? err.message
          : "Não foi possível salvar o planejamento.",
      );
    } finally {
      setConfirming(false);
    }
  };

  const sortedItems = [...items].sort((a, b) => a.date.localeCompare(b.date));
  const weekStarts = [
    ...new Set(sortedItems.map((i) => weekRangeOf(i.date).start)),
  ].sort();

  return (
    <div className="space-y-5">
      {editing.open && (
        <PreviewItemEditor
          item={editing.index !== null ? items[editing.index] : null}
          onSave={saveItem}
          onClose={closeEditor}
        />
      )}

      <div className="rounded-xl border border-white/10 bg-white/5 p-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-300">
          Resumo estratégico
        </p>
        <p className="text-sm text-navy-100/80">{strategicSummary || "—"}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Posts", counts.posts, quotas.posts],
            ["Carrosséis", counts.carousels, quotas.carousels],
            ["Reels", counts.reels, quotas.reels],
            ["Stories", counts.stories, quotas.stories],
          ] as const
        ).map(([label, count, expected]) => (
          <div
            key={label}
            className="rounded-xl border border-white/10 bg-white/5 p-3 text-center"
          >
            <p className="text-2xl font-bold text-white">{count}</p>
            <p className="text-xs text-navy-100/50">
              {label} (contratado: {expected})
            </p>
          </div>
        ))}
      </div>

      {(quotaWarnings.length > 0 ||
        conflicts.length > 0 ||
        pendingCount > 0) && (
        <div className="space-y-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3">
          {pendingCount > 0 && (
            <p className="flex items-start gap-2 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {pendingCount} conteúdo(s) pendente(s) — sem tema definido.
              Preencha antes de aprovar.
            </p>
          )}
          {quotaWarnings.map((w) => (
            <p
              key={w.format}
              className="flex items-start gap-2 text-xs text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {FORMAT_LABELS[w.format]}: {w.actual} de {w.expected} contratados
              — abaixo do combinado.
            </p>
          ))}
          {conflicts.map((c) => (
            <p
              key={c}
              className="flex items-start gap-2 text-xs text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {c}
            </p>
          ))}
        </div>
      )}

      {seasonalUsed.length > 0 && (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-300">
            Datas sazonais utilizadas
          </p>
          <div className="flex flex-wrap gap-2">
            {seasonalUsed.map((i, idx) => (
              <span
                key={`${i.seasonalDateId}-${idx}`}
                className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-navy-100/70"
              >
                {i.seasonalDateName} · {formatDatePt(i.date)}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-300">
          Calendário prévio
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => openEditor(null)}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-navy-100/70 hover:bg-white/5 hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Adicionar
          </button>
          {isManual ? (
            <button
              type="button"
              onClick={doRecalculateManual}
              disabled={regeneratingKey !== null}
              className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-navy-100/70 hover:bg-white/5 hover:text-white disabled:opacity-50"
            >
              {regeneratingKey === "manual-recalculate" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Recalcular planejamento
            </button>
          ) : (
            <button
              type="button"
              onClick={regenerateAll}
              disabled={regeneratingKey !== null}
              className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-navy-100/70 hover:bg-white/5 hover:text-white disabled:opacity-50"
            >
              {regeneratingKey === "all" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Regenerar tudo
            </button>
          )}
        </div>
      </div>

      <div className="space-y-3">
        {weekStarts.map((weekStart) => {
          const { end } = weekRangeOf(weekStart);
          const weekItems = sortedItems.filter(
            (i) => i.date >= weekStart && i.date <= end,
          );
          const key = `week:${weekStart}`;
          return (
            <div
              key={weekStart}
              className="rounded-xl border border-white/10 bg-white/5 p-3"
            >
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-medium text-navy-100/50">
                  Semana de {formatDatePt(weekStart)} a {formatDatePt(end)}
                </p>
                {!isManual && (
                  <button
                    type="button"
                    onClick={() => regenerateWeek(weekStart)}
                    disabled={regeneratingKey !== null}
                    className="flex items-center gap-1 text-xs text-navy-100/50 hover:text-white disabled:opacity-50"
                  >
                    {regeneratingKey === key ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    Regenerar semana
                  </button>
                )}
              </div>
              <div className="space-y-1.5">
                {weekItems.map((item) => {
                  const originalIndex = items.indexOf(item);
                  return (
                    <button
                      key={`${item.date}-${originalIndex}`}
                      type="button"
                      onClick={() => openEditor(originalIndex)}
                      className="flex w-full items-center gap-2 rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2 text-left text-xs transition-colors hover:bg-white/5"
                    >
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${FORMAT_DOT[item.format]}`}
                      />
                      <span className="w-10 shrink-0 text-navy-100/40">
                        {formatDatePt(item.date)}
                      </span>
                      <span className="shrink-0 rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-navy-100/60">
                        {FORMAT_LABELS[item.format]}
                      </span>
                      <span className="flex-1 truncate text-white">
                        {item.title}
                      </span>
                      {item.status === "PENDENTE_CONTEUDO" && (
                        <span className="shrink-0 rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                          Pendente
                        </span>
                      )}
                      {item.seasonalDateName && (
                        <span className="shrink-0 text-[10px] text-amber-300">
                          {item.seasonalDateName}
                        </span>
                      )}
                      {!isManual && (
                        <span
                          role="button"
                          tabIndex={-1}
                          aria-label="Regenerar este item"
                          title="Regenerar este item"
                          onClick={(e) => {
                            e.stopPropagation();
                            regenerateOne(item, originalIndex);
                          }}
                          className="shrink-0 rounded p-1 text-navy-100/30 hover:bg-white/10 hover:text-emerald-300"
                        >
                          {regeneratingKey === `item:${originalIndex}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                        </span>
                      )}
                      <span
                        role="button"
                        tabIndex={-1}
                        aria-label="Excluir este item"
                        title="Excluir este item"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteItem(originalIndex);
                        }}
                        className="shrink-0 rounded p-1 text-navy-100/30 hover:bg-white/10 hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        {items.length === 0 && (
          <p className="py-8 text-center text-sm text-navy-100/40">
            Nenhum conteúdo no planejamento — adicione manualmente ou regenere.
          </p>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </p>
      )}

      <div className="flex items-center justify-between border-t border-white/10 pt-4">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5 hover:text-white"
        >
          Voltar ao wizard
        </button>
        <button
          type="button"
          onClick={doConfirm}
          disabled={confirming || items.length === 0}
          className="flex items-center gap-2 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] active:scale-95 disabled:opacity-50"
        >
          {confirming ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}
          Confirmar e salvar
        </button>
      </div>
    </div>
  );
}
