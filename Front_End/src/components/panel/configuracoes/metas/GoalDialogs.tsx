"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useState,
} from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import type { GoalMetric } from "@prisma/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@frontend/components/ui/Dialog";
import { buildInitialMonths } from "@backend/lib/goals/plan";
import type { GoalUnit } from "@backend/lib/goals/metrics-meta";
import type {
  GoalDTO,
  GoalRevisionDTO,
  GoalWithMonthsDTO,
} from "@backend/lib/goals/types";
import {
  describeRevision,
  formatDateTime,
  formatValue,
  INPUT_HINTS,
  INPUT_PLACEHOLDERS,
  inputFromValue,
  maskInput,
  MONTH_LABELS,
  parseInput,
  UNIT_LABELS,
} from "./goal-format";

export const GOALS_API = "/api/painel/configuracoes/metas";

/**
 * Feature-005: o mesmo painel administra as metas do espaço ativo ou a meta
 * da empresa. Quem decide o escopo de verdade é a rota (`?escopo=empresa` →
 * `requireGoalsAdminFor`); aqui só se monta a URL.
 */
export type GoalsAdminScope = "space" | "company";

export const GoalsScopeContext = createContext<GoalsAdminScope>("space");

export function goalsApiUrl(scope: GoalsAdminScope, path = ""): string {
  const url = `${GOALS_API}${path}`;
  if (scope !== "company") return url;
  return `${url}${url.includes("?") ? "&" : "?"}escopo=empresa`;
}

export function useGoalsApi(): (path?: string) => string {
  const scope = useContext(GoalsScopeContext);
  return useCallback((path = "") => goalsApiUrl(scope, path), [scope]);
}

/** "deste espaço" ou "da empresa" — para os textos que nomeiam o escopo. */
export function useGoalsScopeLabel(): string {
  return useContext(GoalsScopeContext) === "company"
    ? "da empresa"
    : "deste espaço";
}

export const STALE_MESSAGE =
  "Esta meta foi alterada em outra sessão. Atualize os dados antes de tentar novamente.";

export interface MetricOption {
  metric: GoalMetric;
  label: string;
  unit: GoalUnit;
  dayType: "BUSINESS" | "CALENDAR";
}

const dialogCls =
  "max-h-[90vh] overflow-y-auto border-white/10 bg-navy-900 text-white sm:max-w-lg";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/70";
const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none";
const primaryBtn =
  "inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50";
const secondaryBtn =
  "rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white";

async function errorOf(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    error?: string;
  } | null;
  return body?.error ?? fallback;
}

function ErrorText({ id, message }: { id: string; message: string | null }) {
  return (
    <p id={id} role="alert" aria-live="polite" className="text-xs text-red-300">
      {message ?? ""}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Criar / editar
// ---------------------------------------------------------------------------

/** Prévia dos 12 meses — o mesmo rateio do servidor, rotulado como estimativa. */
function MonthsPreview({
  unit,
  value,
  activeFromMonth = 1,
}: {
  unit: GoalUnit;
  value: number;
  activeFromMonth?: number;
}) {
  const months = buildInitialMonths(value, "UNIFORM", activeFromMonth);
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-navy-100/70">
        Prévia dos 12 meses (estimativa — o servidor confirma ao salvar)
      </p>
      <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
        {months.map((m) => (
          <li
            key={MONTH_LABELS[m.month - 1]}
            className={`rounded-lg border px-2 py-1.5 text-xs ${
              m.weightBps === 0
                ? "border-white/5 bg-transparent text-navy-100/40"
                : "border-white/10 bg-white/5"
            }`}
          >
            <span className="block text-navy-100/50">
              {MONTH_LABELS[m.month - 1]}
              {m.weightBps === 0 ? " · fora" : ""}
            </span>
            <span className="font-medium text-white">
              {formatValue(unit, m.target)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function GoalCreateDialog({
  open,
  onClose,
  metrics,
  years,
  initialYear,
  usedMetrics,
  onSaved,
  activeFromMonth = 1,
}: {
  open: boolean;
  onClose: () => void;
  metrics: MetricOption[];
  /** Anos que aceitam meta nova (nenhum encerrado). */
  years: number[];
  initialYear: number;
  /** Métricas que já têm meta (ativa ou arquivada) em cada ano. */
  usedMetrics: (year: number) => Set<GoalMetric>;
  onSaved: (goal: GoalDTO) => void;
  /** Início operacional do espaço no ano selecionado (D11). */
  activeFromMonth?: number;
}) {
  const api = useGoalsApi();
  const scopeLabel = useGoalsScopeLabel();
  const ids = useId();
  const [year, setYear] = useState(initialYear);
  const options = metrics.filter((m) => !usedMetrics(year).has(m.metric));
  const [metric, setMetric] = useState<GoalMetric | "">("");
  const [raw, setRaw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setYear(initialYear);
    setRaw("");
    setError(null);
  }, [open, initialYear]);

  const selected =
    options.find((m) => m.metric === metric) ?? options[0] ?? null;
  const parsed = selected ? parseInput(selected.unit, raw) : null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    if (!parsed?.ok) {
      setError(parsed?.error ?? "Informe a meta anual.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(api(""), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          year,
          metric: selected.metric,
          annualTarget: parsed.value,
        }),
      });
      if (!res.ok) {
        setError(await errorOf(res, "Não foi possível criar a meta."));
        return;
      }
      const body = (await res.json()) as { goal: GoalDTO };
      onSaved(body.goal);
    } catch {
      setError("Não foi possível criar a meta.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className={dialogCls}>
        <DialogHeader>
          <DialogTitle className="text-white">Nova meta</DialogTitle>
          <DialogDescription className="text-navy-100/60">
            A meta anual é dividida igualmente pelos 12 meses. O ritmo
            necessário é recalculado pelo realizado.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${ids}-metric`} className={labelCls}>
                Métrica
              </label>
              <select
                id={`${ids}-metric`}
                value={selected?.metric ?? ""}
                onChange={(e) => {
                  setMetric(e.target.value as GoalMetric);
                  setRaw("");
                  setError(null);
                }}
                className={inputCls}
                disabled={options.length === 0}
              >
                {options.map((m) => (
                  <option key={m.metric} value={m.metric}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${ids}-year`} className={labelCls}>
                Ano
              </label>
              <select
                id={`${ids}-year`}
                value={year}
                onChange={(e) => {
                  setYear(Number(e.target.value));
                  setMetric("");
                }}
                className={inputCls}
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {selected ? (
            <>
              <div>
                <label htmlFor={`${ids}-target`} className={labelCls}>
                  Meta anual ({UNIT_LABELS[selected.unit]})
                </label>
                <input
                  id={`${ids}-target`}
                  value={raw}
                  onChange={(e) => {
                    setRaw(maskInput(selected.unit, e.target.value));
                    setError(null);
                  }}
                  inputMode={selected.unit === "MINUTES" ? "text" : "numeric"}
                  placeholder={INPUT_PLACEHOLDERS[selected.unit]}
                  aria-describedby={`${ids}-hint ${ids}-error`}
                  aria-invalid={Boolean(error)}
                  className={inputCls}
                />
                <p
                  id={`${ids}-hint`}
                  className="mt-1 text-[11px] text-navy-100/40"
                >
                  {INPUT_HINTS[selected.unit]}
                </p>
              </div>
              {parsed?.ok && parsed.value > 0 && (
                <MonthsPreview
                  unit={selected.unit}
                  value={parsed.value}
                  activeFromMonth={activeFromMonth}
                />
              )}
            </>
          ) : (
            <p className="text-xs text-navy-100/60">
              Todas as métricas {scopeLabel} já têm meta em {year}.
            </p>
          )}
          <ErrorText id={`${ids}-error`} message={error} />
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={saving || !selected}
              className={primaryBtn}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Criar meta
            </button>
            <button type="button" onClick={onClose} className={secondaryBtn}>
              Cancelar
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function GoalEditDialog({
  goal,
  onClose,
  onSaved,
  onStale,
}: {
  goal: GoalDTO | null;
  onClose: () => void;
  onSaved: () => void;
  /** Outra sessão mudou a meta: a lista precisa ser recarregada. */
  onStale: () => void;
}) {
  const api = useGoalsApi();
  const ids = useId();
  const [fresh, setFresh] = useState<GoalWithMonthsDTO | null>(null);
  const [raw, setRaw] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!goal) return;
    setFresh(null);
    setRaw(inputFromValue(goal.unit, goal.annualTarget));
    setReason("");
    setError(null);
    fetch(api(`/${goal.id}`))
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { goal?: GoalWithMonthsDTO } | null) => {
        if (body?.goal) setFresh(body.goal);
      })
      .catch(() => {});
  }, [api, goal]);

  if (!goal) return null;
  const version = fresh?.version ?? goal.version;
  const hasLocked = fresh?.months.some((m) => m.locked) ?? false;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = parseInput(goal.unit, raw);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(api(`/${goal.id}`), {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version,
          annualTarget: parsed.value,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        }),
      });
      if (res.ok) {
        onSaved();
        return;
      }
      const message = await errorOf(res, "Não foi possível salvar.");
      if (res.status === 409) {
        // 409 é conflito de versão OU recusa de regra (ex.: abaixo dos meses
        // encerrados). Relê a meta: se a versão mudou, foi outra sessão.
        const latest = await fetch(api(`/${goal.id}`))
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        const latestGoal = (latest as { goal?: GoalWithMonthsDTO } | null)
          ?.goal;
        if (!latestGoal || latestGoal.version !== version) {
          if (latestGoal) setFresh(latestGoal);
          setError(STALE_MESSAGE);
          onStale();
          return;
        }
      }
      setError(message);
    } catch {
      setError("Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className={dialogCls}>
        <DialogHeader>
          <DialogTitle className="text-white">
            Editar meta anual — {goal.label} {goal.year}
          </DialogTitle>
          <DialogDescription className="text-navy-100/60">
            Só a meta anual muda. Métrica e ano ficam como estão.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          {hasLocked && (
            <p className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Os meses encerrados não serão alterados. O valor restante será
              redistribuído entre os meses abertos.
            </p>
          )}
          <div>
            <label htmlFor={`${ids}-target`} className={labelCls}>
              Meta anual ({UNIT_LABELS[goal.unit]})
            </label>
            <input
              id={`${ids}-target`}
              value={raw}
              onChange={(e) => {
                setRaw(maskInput(goal.unit, e.target.value));
                setError(null);
              }}
              inputMode={goal.unit === "MINUTES" ? "text" : "numeric"}
              aria-describedby={`${ids}-hint ${ids}-error`}
              aria-invalid={Boolean(error)}
              className={inputCls}
            />
            <p id={`${ids}-hint`} className="mt-1 text-[11px] text-navy-100/40">
              {INPUT_HINTS[goal.unit]}
            </p>
          </div>
          <div>
            <label htmlFor={`${ids}-reason`} className={labelCls}>
              Motivo (opcional)
            </label>
            <input
              id={`${ids}-reason`}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              className={inputCls}
            />
          </div>
          <ErrorText id={`${ids}-error`} message={error} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving} className={primaryBtn}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar meta anual
            </button>
            <button type="button" onClick={onClose} className={secondaryBtn}>
              Cancelar
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Histórico
// ---------------------------------------------------------------------------

export function GoalHistoryDialog({
  goal,
  timeZone,
  onClose,
}: {
  goal: GoalDTO | null;
  timeZone: string;
  onClose: () => void;
}) {
  const api = useGoalsApi();
  const [revisions, setRevisions] = useState<GoalRevisionDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!goal) return;
    setRevisions(null);
    setError(null);
    fetch(api(`/${goal.id}/historico`))
      .then(async (r) => {
        if (!r.ok) throw new Error(await errorOf(r, "Histórico indisponível."));
        return r.json() as Promise<{ revisions: GoalRevisionDTO[] }>;
      })
      .then((body) => setRevisions(body.revisions))
      .catch((e: Error) => setError(e.message));
  }, [api, goal]);

  if (!goal) return null;
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className={dialogCls}>
        <DialogHeader>
          <DialogTitle className="text-white">
            Histórico — {goal.label} {goal.year}
          </DialogTitle>
          <DialogDescription className="text-navy-100/60">
            Toda mudança da meta fica registrada, com autor e data.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-xs text-red-300">
            {error}
          </p>
        )}
        {!revisions && !error && (
          <Loader2 className="mx-auto h-5 w-5 animate-spin text-navy-100/30" />
        )}
        {revisions && (
          <ol className="space-y-2">
            {[...revisions].reverse().map((revision) => {
              const text = describeRevision(
                revision.kind,
                revision.changes,
                goal.unit,
              );
              return (
                <li
                  key={revision.id}
                  className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs"
                >
                  <p className="text-navy-100/50">
                    {formatDateTime(revision.changedAt, timeZone)} ·{" "}
                    {revision.changedByName ?? "Usuário removido"}
                  </p>
                  <p className="mt-0.5 font-semibold text-white">
                    {text.title}
                  </p>
                  {text.lines.map((line) => (
                    <p key={line} className="text-navy-100/70">
                      {line}
                    </p>
                  ))}
                  {revision.reason && (
                    <p className="mt-1 text-navy-100/60">
                      Motivo: {revision.reason}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Arquivar
// ---------------------------------------------------------------------------

export function GoalArchiveDialog({
  goal,
  onClose,
  onArchived,
  onStale,
}: {
  goal: GoalDTO | null;
  onClose: () => void;
  onArchived: () => void;
  onStale: () => void;
}) {
  const api = useGoalsApi();
  const ids = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setReason("");
    setError(null);
  }, [goal]);

  if (!goal) return null;

  const archive = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(api(`/${goal.id}/arquivar`), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version: goal.version,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        }),
      });
      if (res.ok) {
        onArchived();
        return;
      }
      if (res.status === 409) {
        setError(STALE_MESSAGE);
        onStale();
        return;
      }
      setError(await errorOf(res, "Não foi possível arquivar."));
    } catch {
      setError("Não foi possível arquivar.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className={dialogCls}>
        <DialogHeader>
          <DialogTitle className="text-white">
            Arquivar meta — {goal.label} {goal.year}
          </DialogTitle>
          <DialogDescription className="text-navy-100/60">
            Esta meta continuará no histórico e não poderá ser recriada para
            esta mesma métrica e ano.
          </DialogDescription>
        </DialogHeader>
        <div>
          <label htmlFor={`${ids}-reason`} className={labelCls}>
            Motivo (opcional)
          </label>
          <input
            id={`${ids}-reason`}
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            className={inputCls}
          />
        </div>
        <ErrorText id={`${ids}-error`} message={error} />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={archive}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-500 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Arquivar meta
          </button>
          <button type="button" onClick={onClose} className={secondaryBtn}>
            Cancelar
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
