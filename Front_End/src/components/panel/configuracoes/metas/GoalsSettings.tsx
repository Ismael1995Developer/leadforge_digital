"use client";

import { useCallback, useEffect, useId, useState } from "react";
import {
  Archive,
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  Lock,
  Pencil,
  Plus,
} from "lucide-react";
import type { GoalMetric } from "@prisma/client";
import type {
  Forecast,
  RequiredPace,
  TodayGoal,
  WeeklyGoalProgress,
} from "@backend/lib/goals/engine";
import type { GoalUnit } from "@backend/lib/goals/metrics-meta";
import type { GoalProgressDTO } from "@backend/lib/goals/progress";
import type { GoalDTO, GoalWithMonthsDTO } from "@backend/lib/goals/types";
import type { GoalYearViewDTO } from "@backend/lib/goals/year";
import { GoalYearChart } from "@frontend/components/panel/metas/LazyGoalYearChart";
import {
  GoalArchiveDialog,
  GoalCreateDialog,
  GoalEditDialog,
  GoalHistoryDialog,
  GoalsScopeContext,
  useGoalsApi,
  useGoalsScopeLabel,
  type GoalsAdminScope,
  type MetricOption,
} from "./GoalDialogs";
import { ArchivedBadge, GoalStatusBadge } from "./GoalStatusBadge";
import {
  formatDayKey,
  formatPercent,
  formatPerDay,
  formatValue,
  MONTH_LABELS,
  UNIT_LABELS,
} from "./goal-format";

/**
 * Configurações › Metas (GOALS.4). Só apresenta: metas, meses, progresso e
 * histórico chegam prontos da API — nenhuma conta de meta é refeita aqui. A
 * permissão é do servidor (dono/Master); esconder o card é só UX.
 */

interface YearConfigDTO {
  year: number;
  activeFromMonth: number;
  persisted: boolean;
}

interface ListPayload {
  goals: GoalDTO[];
  metrics: MetricOption[];
  currentYear: number;
  timeZone: string;
  yearConfig?: YearConfigDTO;
}

type ProgressState =
  | { state: "loading" }
  | { state: "ok"; data: GoalProgressDTO }
  | { state: "error"; message: string };

type DialogState =
  | { kind: "create" }
  | { kind: "edit"; goal: GoalDTO }
  | { kind: "history"; goal: GoalDTO }
  | { kind: "archive"; goal: GoalDTO }
  | null;

const btn =
  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors";
const ghostBtn = `${btn} border border-white/10 text-navy-100/80 hover:bg-white/10 hover:text-white`;

function forecastText(forecast: Forecast, unit: GoalUnit): string {
  if (!forecast.available) {
    return forecast.reason === "TOO_EARLY"
      ? `A partir do ${forecast.minElapsedDays}º dia útil`
      : "Sem dias úteis no mês";
  }
  const value = formatValue(unit, forecast.value);
  return forecast.kind === "PORTFOLIO" ? `${value} (se pagas em dia)` : value;
}

function paceText(
  pace: RequiredPace,
  unit: GoalUnit,
  dayType: "BUSINESS" | "CALENDAR",
): string {
  const per = dayType === "CALENDAR" ? "por dia" : "por dia útil";
  switch (pace.state) {
    case "OPEN":
      return `${formatPerDay(unit, pace.perDay, pace.perDayTenths)} ${per} · ${pace.days} ${pace.days === 1 ? "dia restante" : "dias restantes"}`;
    case "FROM_NEXT_COUNTED_DAY":
      return `${formatPerDay(unit, pace.perDay, pace.perDayTenths)} ${per}${pace.nextCountedDayKey ? ` a partir de ${formatDayKey(pace.nextCountedDayKey)}` : ""}`;
    case "NO_DAYS_LEFT":
      return `Sem dias úteis restantes — faltam ${formatValue(unit, pace.remaining)}`;
    case "PERIOD_ENDED":
      return "Mês encerrado";
  }
}

function todayText(today: TodayGoal, unit: GoalUnit): string | null {
  if (today.state === "OPEN") {
    return `Meta de hoje ${formatPerDay(unit, today.target, today.targetTenths)} · feito ${formatValue(unit, today.done)} · falta ${formatValue(unit, today.remaining)}`;
  }
  if (today.state === "NOT_A_COUNTED_DAY") {
    return `Hoje não é dia útil${today.nextCountedDayKey ? ` — o ritmo volta em ${formatDayKey(today.nextCountedDayKey)}` : ""}`;
  }
  return null;
}

function weekText(week: WeeklyGoalProgress | null, unit: GoalUnit) {
  if (!week) return null;
  if (week.state === "NO_DAYS_IN_WEEK") return "Sem dias úteis nesta semana";
  return `Meta da semana ${formatPerDay(unit, week.target, week.targetTenths)} · feito ${formatValue(unit, week.realized)} · falta ${formatValue(unit, week.remaining)}`;
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-navy-100/50">{label}</dt>
      {/* Quebra em vez de cortar: no celular "(se pagas em dia)" sumia. */}
      <dd className="break-words text-sm font-semibold text-white">{value}</dd>
    </div>
  );
}

/** Os 12 meses gravados (`GoalMonth.target`), com o estado de cada um. */
function MonthsGrid({
  goal,
  currentMonth,
}: {
  goal: GoalWithMonthsDTO;
  currentMonth: number | null;
}) {
  return (
    <ul
      aria-label={`Metas mensais de ${goal.year}`}
      className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-6"
    >
      {goal.months.map((m) => {
        const inactive = m.weightBps === 0;
        const current = !m.locked && !inactive && m.month === currentMonth;
        const stateLabel = inactive
          ? "Fora"
          : m.locked
            ? m.closedAt
              ? "Fechado"
              : "Encerrado"
            : current
              ? "Atual"
              : "Futuro";
        return (
          <li
            key={m.month}
            className={`rounded-lg border px-2 py-1.5 text-xs ${
              inactive
                ? "border-white/5 bg-transparent text-navy-100/35"
                : m.locked
                  ? "border-white/5 bg-white/[0.03] text-navy-100/40"
                  : current
                    ? "border-orange-400/60 bg-orange-500/10 text-white"
                    : "border-white/10 bg-white/5 text-white"
            }`}
          >
            <span className="flex items-center justify-between gap-1">
              <span className="font-medium">{MONTH_LABELS[m.month - 1]}</span>
              <span className="inline-flex items-center gap-0.5 text-[10px] text-navy-100/50">
                {m.locked && !inactive && (
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                )}
                {stateLabel}
              </span>
            </span>
            <span className="block font-semibold">
              {formatValue(goal.unit, m.target)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function GoalCard({
  goal,
  progress,
  dayType,
  readOnly,
  expanded,
  onToggle,
  onEdit,
  onHistory,
  onArchive,
}: {
  goal: GoalDTO;
  progress: ProgressState | undefined;
  dayType: "BUSINESS" | "CALENDAR";
  readOnly: boolean;
  expanded: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onHistory: () => void;
  onArchive: () => void;
}) {
  const api = useGoalsApi();
  const detailsId = useId();
  const [months, setMonths] = useState<GoalWithMonthsDTO | null>(null);
  const [yearView, setYearView] = useState<GoalYearViewDTO | null>(null);
  const archived = goal.archivedAt !== null;
  const data = progress?.state === "ok" ? progress.data : null;
  const unit = goal.unit;

  useEffect(() => {
    if (!expanded) return;
    let alive = true;
    fetch(api(`/${goal.id}`))
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { goal?: GoalWithMonthsDTO } | null) => {
        if (alive && body?.goal) setMonths(body.goal);
      })
      .catch(() => {});
    fetch(api(`/${goal.id}/ano`))
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { year?: GoalYearViewDTO } | null) => {
        if (alive && body?.year) setYearView(body.year);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [api, expanded, goal.id, goal.version]);

  const yearEnded = data?.asOf.yearState === "ENDED";
  const inProgress = data?.asOf.yearState === "IN_PROGRESS";
  const monthName = data
    ? MONTH_LABELS[data.month.month - 1].toLowerCase()
    : "";

  return (
    <li className="rounded-2xl border border-white/10 bg-white/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-white">
            {goal.label}
          </h3>
          <p className="text-[11px] text-navy-100/50">
            {goal.year} · {UNIT_LABELS[unit]}
          </p>
        </div>
        {archived ? (
          <ArchivedBadge />
        ) : yearEnded && data?.year.status ? (
          <GoalStatusBadge status={data.year.status} />
        ) : data ? (
          <GoalStatusBadge status={data.month.status} />
        ) : null}
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Meta anual" value={formatValue(unit, goal.annualTarget)} />
        {!archived && (
          <>
            <Stat
              label="Realizado no ano"
              value={
                data ? formatValue(unit, data.year.realizedThroughMonth) : "—"
              }
            />
            <Stat
              label="Atingido"
              value={data ? formatPercent(data.year.percentBps) : "—"}
            />
            {!yearEnded && (
              <>
                <Stat
                  label={
                    data ? `Necessária em ${monthName}` : "Necessária no mês"
                  }
                  value={
                    data ? formatValue(unit, data.month.requiredTarget) : "—"
                  }
                />
                <Stat
                  label="Projeção do mês"
                  value={data ? forecastText(data.month.forecast, unit) : "—"}
                />
              </>
            )}
          </>
        )}
      </dl>

      {progress?.state === "loading" && (
        <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-navy-100/40">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          Calculando o progresso…
        </p>
      )}
      {progress?.state === "error" && (
        <p role="alert" className="mt-2 text-[11px] text-red-300">
          {progress.message}
        </p>
      )}
      {archived && (
        <p className="mt-2 text-[11px] text-navy-100/50">
          Arquivada — somente leitura.
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={detailsId}
          className={ghostBtn}
        >
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {expanded ? "Ocultar detalhes" : "Ver detalhes"}
        </button>
        {!readOnly && !archived && (
          <button type="button" onClick={onEdit} className={ghostBtn}>
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Editar meta anual
          </button>
        )}
        <button type="button" onClick={onHistory} className={ghostBtn}>
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          Ver histórico
        </button>
        {!readOnly && !archived && (
          <button
            type="button"
            onClick={onArchive}
            className={`${btn} border border-red-500/30 text-red-300 hover:bg-red-500/10`}
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            Arquivar
          </button>
        )}
      </div>

      {expanded && (
        <div
          id={detailsId}
          className="mt-4 space-y-4 border-t border-white/10 pt-4"
        >
          {data && inProgress && !archived && (
            <section
              aria-label={`Mês atual: ${monthName}`}
              className="space-y-3"
            >
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Stat
                  label={`Meta original de ${monthName}`}
                  value={formatValue(unit, data.month.originalTarget)}
                />
                <Stat
                  label="Necessária para atingir a anual"
                  value={formatValue(unit, data.month.requiredTarget)}
                />
              </dl>
              <p className="text-[11px] leading-relaxed text-navy-100/50">
                A meta original é o plano do mês (a anual dividida pelos 12
                meses). A necessária é quanto este mês precisa entregar para a
                anual fechar, considerando o realizado até o mês passado.
              </p>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Stat
                  label="Realizado no mês"
                  value={formatValue(unit, data.month.realized)}
                />
                <Stat
                  label="Falta no mês"
                  value={formatValue(unit, data.month.remaining)}
                />
                <Stat
                  label="Projeção"
                  value={forecastText(data.month.forecast, unit)}
                />
              </dl>
              <ul className="space-y-1 text-xs text-navy-100/70">
                <li>
                  <span className="text-navy-100/50">Necessário: </span>
                  {paceText(data.month.requiredPerDay, unit, dayType)}
                </li>
                {todayText(data.month.today, unit) && (
                  <li>{todayText(data.month.today, unit)}</li>
                )}
                {weekText(data.month.week, unit) && (
                  <li>{weekText(data.month.week, unit)}</li>
                )}
                {data.month.forecast.kind === "PORTFOLIO" &&
                  data.month.forecast.overdue > 0 && (
                    <li>
                      Vencido sem pagamento (fora da projeção):{" "}
                      {formatValue(unit, data.month.forecast.overdue)}
                    </li>
                  )}
              </ul>
            </section>
          )}
          {yearView && !archived && <GoalYearChart view={yearView} />}
          {months ? (
            <MonthsGrid
              goal={months}
              currentMonth={inProgress && data ? data.month.month : null}
            />
          ) : (
            <Loader2 className="h-4 w-4 animate-spin text-navy-100/30" />
          )}
        </div>
      )}
    </li>
  );
}

/**
 * `scope="company"` (Feature-005): a mesma tela administra a meta da
 * empresa — só receita recebida, somada dos espaços consolidados. A rota
 * decide o escopo de verdade; o contexto só leva `?escopo=empresa` às URLs.
 */
export function GoalsSettings({
  scope = "space",
}: {
  scope?: GoalsAdminScope;
} = {}) {
  return (
    <GoalsScopeContext.Provider value={scope}>
      <GoalsSettingsPanel />
    </GoalsScopeContext.Provider>
  );
}

function GoalsSettingsPanel() {
  const api = useGoalsApi();
  const scopeLabel = useGoalsScopeLabel();
  const ids = useId();
  const [data, setData] = useState<ListPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [progress, setProgress] = useState<Record<string, ProgressState>>({});
  const [dialog, setDialog] = useState<DialogState>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [yearConfig, setYearConfig] = useState<YearConfigDTO | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(api(`?includeArchived=true`));
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setLoadError(body?.error ?? "Não foi possível carregar as metas.");
        return;
      }
      const body = (await res.json()) as ListPayload;
      setLoadError(null);
      setData(body);
      setYear((current) => current ?? body.currentYear);
      if (body.yearConfig) setYearConfig(body.yearConfig);
    } catch {
      setLoadError("Não foi possível carregar as metas.");
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (year === null) return;
    let alive = true;
    fetch(api(`/ano-config?year=${year}`))
      .then(async (r) => {
        const body = (await r.json().catch(() => null)) as {
          config?: YearConfigDTO;
        } | null;
        if (alive && r.ok && body?.config) setYearConfig(body.config);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [api, year]);

  const saveActiveFrom = async (activeFromMonth: number) => {
    if (year === null || data == null || year < data.currentYear) return;
    setSavingConfig(true);
    try {
      const res = await fetch(api(`/ano-config`), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year, activeFromMonth }),
      });
      const body = (await res.json().catch(() => null)) as {
        config?: YearConfigDTO;
        goalsUpdated?: number;
        error?: string;
      } | null;
      if (!res.ok || !body?.config) {
        setNotice(body?.error ?? "Não foi possível salvar o início das metas.");
        return;
      }
      setYearConfig(body.config);
      const n = body.goalsUpdated ?? 0;
      setNotice(
        n > 0
          ? `Início atualizado. ${n} meta(s) redistribuída(s).`
          : "Início do ano de metas salvo.",
      );
      await load();
    } catch {
      setNotice("Não foi possível salvar o início das metas.");
    } finally {
      setSavingConfig(false);
    }
  };

  useEffect(() => {
    if (!data || year === null) return;
    const active = data.goals.filter((g) => g.year === year && !g.archivedAt);
    let alive = true;
    setProgress((prev) => {
      const next = { ...prev };
      for (const g of active) next[g.id] = { state: "loading" };
      return next;
    });
    for (const g of active) {
      fetch(api(`/${g.id}/progresso`))
        .then(async (r) => {
          const body = (await r.json().catch(() => null)) as {
            progress?: GoalProgressDTO;
            error?: string;
          } | null;
          if (!r.ok || !body?.progress) {
            throw new Error(body?.error ?? "Progresso indisponível.");
          }
          return body.progress;
        })
        .then((p) => {
          if (alive) {
            setProgress((prev) => ({
              ...prev,
              [g.id]: { state: "ok", data: p },
            }));
          }
        })
        .catch((e: Error) => {
          if (alive) {
            setProgress((prev) => ({
              ...prev,
              [g.id]: { state: "error", message: e.message },
            }));
          }
        });
    }
    return () => {
      alive = false;
    };
  }, [api, data, year]);

  if (loadError) {
    return (
      <p role="alert" className="text-sm text-red-300">
        {loadError}
      </p>
    );
  }
  if (!data || year === null) {
    return (
      <div className="flex justify-center py-6">
        <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
      </div>
    );
  }

  const { currentYear, metrics, timeZone } = data;
  const readOnly = year < currentYear;
  const years = [
    ...new Set([
      ...data.goals.map((g) => g.year),
      currentYear,
      currentYear + 1,
      currentYear + 2,
    ]),
  ].sort((a, b) => a - b);
  const creatableYears = years.filter((y) => y >= currentYear);
  const usedMetrics = (y: number) =>
    new Set<GoalMetric>(
      data.goals.filter((g) => g.year === y).map((g) => g.metric),
    );
  const remaining = metrics.filter((m) => !usedMetrics(year).has(m.metric));
  const goalsOfYear = data.goals.filter(
    (g) => g.year === year && (showArchived || !g.archivedAt),
  );
  const dayTypeOf = (metric: GoalMetric) =>
    metrics.find((m) => m.metric === metric)?.dayType ?? "BUSINESS";

  const closeAndReload = async (message?: string, expandId?: string) => {
    setDialog(null);
    if (message) setNotice(message);
    await load();
    if (expandId) setExpanded(expandId);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label
              htmlFor={`${ids}-year`}
              className="mb-1 block text-xs font-medium text-navy-100/70"
            >
              Ano
            </label>
            <select
              id={`${ids}-year`}
              value={year}
              onChange={(e) => {
                setYear(Number(e.target.value));
                setExpanded(null);
              }}
              className="rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white focus:border-emerald-500/50 focus:outline-none"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          <label className="inline-flex items-center gap-2 pb-2 text-xs text-navy-100/70">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            Mostrar arquivadas
          </label>
        </div>
        <button
          type="button"
          onClick={() => setDialog({ kind: "create" })}
          disabled={readOnly || remaining.length === 0}
          className={`${btn} bg-white/10 text-white hover:bg-white/15 disabled:opacity-40`}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Nova meta
        </button>
      </div>

      {readOnly && (
        <p className="text-xs text-navy-100/50">
          Ano encerrado: somente leitura.
        </p>
      )}
      {yearConfig && (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label
                htmlFor={`${ids}-active-from`}
                className="mb-1 block text-xs font-medium text-navy-100/70"
              >
                Metas {scopeLabel} valem a partir de
              </label>
              <select
                id={`${ids}-active-from`}
                value={yearConfig.activeFromMonth}
                disabled={readOnly || savingConfig}
                onChange={(e) => void saveActiveFrom(Number(e.target.value))}
                className="rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white focus:border-emerald-500/50 focus:outline-none disabled:opacity-40"
              >
                {MONTH_LABELS.map((label, i) => (
                  <option key={label} value={i + 1}>
                    {label} / {year}
                  </option>
                ))}
              </select>
            </div>
            {savingConfig && (
              <Loader2
                className="mb-2 h-4 w-4 animate-spin text-navy-100/40"
                aria-hidden="true"
              />
            )}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-navy-100/50">
            Meses anteriores ao início não geram déficit nem contam como não
            cumpridos. A meta anual é rateada só a partir deste mês.
          </p>
        </div>
      )}
      {!readOnly && remaining.length === 0 && metrics.length > 0 && (
        <p className="text-xs text-navy-100/50">
          Todas as métricas {scopeLabel} já têm meta em {year}.
        </p>
      )}
      <p aria-live="polite" className="text-xs text-emerald-300">
        {notice ?? ""}
      </p>

      {goalsOfYear.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/10 py-8 text-center text-xs text-navy-100/50">
          Nenhuma meta para {year}.
          {!readOnly &&
            remaining.length > 0 &&
            " Use “Nova meta” para definir a primeira."}
        </p>
      ) : (
        <ul className="space-y-3">
          {goalsOfYear.map((goal) => (
            <GoalCard
              key={goal.id}
              goal={goal}
              progress={progress[goal.id]}
              dayType={dayTypeOf(goal.metric)}
              readOnly={readOnly}
              expanded={expanded === goal.id}
              onToggle={() =>
                setExpanded((current) => (current === goal.id ? null : goal.id))
              }
              onEdit={() => setDialog({ kind: "edit", goal })}
              onHistory={() => setDialog({ kind: "history", goal })}
              onArchive={() => setDialog({ kind: "archive", goal })}
            />
          ))}
        </ul>
      )}

      <GoalCreateDialog
        open={dialog?.kind === "create"}
        onClose={() => setDialog(null)}
        metrics={metrics}
        years={creatableYears}
        initialYear={readOnly ? currentYear : year}
        usedMetrics={usedMetrics}
        activeFromMonth={yearConfig?.activeFromMonth ?? 1}
        onSaved={(goal) => {
          setYear(goal.year);
          void closeAndReload("Meta criada.", goal.id);
        }}
      />
      <GoalEditDialog
        goal={dialog?.kind === "edit" ? dialog.goal : null}
        onClose={() => setDialog(null)}
        onSaved={() => void closeAndReload("Meta anual atualizada.")}
        onStale={() => void load()}
      />
      <GoalHistoryDialog
        goal={dialog?.kind === "history" ? dialog.goal : null}
        timeZone={timeZone}
        onClose={() => setDialog(null)}
      />
      <GoalArchiveDialog
        goal={dialog?.kind === "archive" ? dialog.goal : null}
        onClose={() => setDialog(null)}
        onArchived={() => void closeAndReload("Meta arquivada.")}
        onStale={() => void load()}
      />
    </div>
  );
}
