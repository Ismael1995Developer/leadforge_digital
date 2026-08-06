"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";

interface TeamOption {
  id: string;
  name: string;
}

interface SalesGoalRow {
  id: string;
  period: string;
  assigneeId: string | null;
  assigneeName: string | null;
  targetRevenue: number | null;
  targetDeals: number | null;
}

function currentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none";

/** Metas de receita/negócios ganhos por período (CRM Fase 5) — time inteiro
 *  ou por vendedor. Admin. */
export function CrmGoalsSettings() {
  const [period, setPeriod] = useState(currentPeriod());
  const [team, setTeam] = useState<TeamOption[]>([]);
  const [goals, setGoals] = useState<SalesGoalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [assigneeId, setAssigneeId] = useState("");
  const [targetRevenue, setTargetRevenue] = useState("");
  const [targetDeals, setTargetDeals] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/equipe")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.team) setTeam(j.team);
      })
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/painel/crm/metas?period=${period}`);
      const j = r.ok ? await r.json() : { goals: [] };
      setGoals(j.goals ?? []);
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await fetch("/api/painel/crm/metas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          period,
          assigneeId: assigneeId || undefined,
          targetRevenue: targetRevenue || undefined,
          targetDeals: targetDeals || undefined,
        }),
      });
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        setError(j.error ?? "Não foi possível salvar.");
        return;
      }
      setShowForm(false);
      setAssigneeId("");
      setTargetRevenue("");
      setTargetDeals("");
      await load();
    } catch {
      setError("Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    const r = await fetch(`/api/painel/crm/metas/${id}`, { method: "DELETE" });
    if (r.ok) setGoals((prev) => prev.filter((g) => g.id !== id));
  };

  const assigneesWithGoal = new Set(goals.map((g) => g.assigneeId));
  const availableTeam = team.filter((t) => !assigneesWithGoal.has(t.id));
  const canAddTeamGoal = !assigneesWithGoal.has(null);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <input
          type="month"
          value={period}
          onChange={(e) => e.target.value && setPeriod(e.target.value)}
          className="rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white focus:border-emerald-500/50 focus:outline-none"
        />
        {!showForm && (canAddTeamGoal || availableTeam.length > 0) && (
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/15"
          >
            <Plus className="h-3.5 w-3.5" />
            Nova meta
          </button>
        )}
      </div>

      {showForm && (
        <div className="mb-3 space-y-3 rounded-xl border border-white/10 bg-navy-950/40 p-4">
          <select
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
            className={inputCls}
          >
            {canAddTeamGoal && (
              <option value="" className="bg-navy-950">
                Time inteiro
              </option>
            )}
            {availableTeam.map((t) => (
              <option key={t.id} value={t.id} className="bg-navy-950">
                {t.name}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input
              value={targetRevenue}
              onChange={(e) => setTargetRevenue(e.target.value)}
              placeholder="Meta de receita (R$)"
              inputMode="decimal"
              className={inputCls}
            />
            <input
              value={targetDeals}
              onChange={(e) => setTargetDeals(e.target.value)}
              placeholder="Meta de negócios ganhos"
              inputMode="numeric"
              className={inputCls}
            />
          </div>
          {error && <p className="text-xs text-red-300">{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={save}
              disabled={
                saving || (!targetRevenue.trim() && !targetDeals.trim())
              }
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar
            </button>
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setError(null);
              }}
              className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
        </div>
      ) : goals.length === 0 ? (
        <p className="py-4 text-center text-xs text-navy-100/30">
          Nenhuma meta cadastrada para este período.
        </p>
      ) : (
        <ul className="space-y-2">
          {goals.map((g) => (
            <li
              key={g.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-white">
                  {g.assigneeName ?? "Time inteiro"}
                </p>
                <p className="text-xs text-navy-100/50">
                  {g.targetRevenue != null && brl.format(g.targetRevenue)}
                  {g.targetRevenue != null && g.targetDeals != null && " · "}
                  {g.targetDeals != null && `${g.targetDeals} negócio(s)`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => remove(g.id)}
                aria-label="Excluir meta"
                className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-red-500/10 hover:text-red-300"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
