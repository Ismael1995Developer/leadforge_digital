"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import {
  MANUAL_OBJECTIVE_OPTIONS,
  MANUAL_PILLAR_PRESETS,
} from "@backend/lib/planejamento-editorial/manual-types";
import type { ManualObjetivosPilaresAnswers } from "@backend/lib/planejamento-editorial/manual-types";
import { chipButtonCls, inputCls, labelCls } from "../formClasses";

interface Step3Props {
  value: Partial<ManualObjetivosPilaresAnswers>;
  onChange: (value: Partial<ManualObjetivosPilaresAnswers>) => void;
}

export function Step3ObjetivosPilares({ value, onChange }: Step3Props) {
  const objectives = value.objectives ?? [];
  const pillars = value.pillars ?? [];
  const [newPillar, setNewPillar] = useState("");

  const toggleObjective = (v: string) => {
    const next = objectives.includes(v)
      ? objectives.filter((o) => o !== v)
      : [...objectives, v];
    const patch: Partial<ManualObjetivosPilaresAnswers> = { objectives: next };
    if (value.primaryObjective && !next.includes(value.primaryObjective)) {
      patch.primaryObjective = next[0];
    }
    onChange(patch);
  };

  const sum = pillars.reduce((s, p) => s + (p.percentage || 0), 0);
  const isBalanced = Math.abs(sum - 100) <= 0.01;

  const setPillars = (next: { pillar: string; percentage: number }[]) =>
    onChange({ pillars: next });

  const addPillar = (pillar: string) => {
    if (!pillar.trim() || pillars.some((p) => p.pillar === pillar)) return;
    setPillars([...pillars, { pillar, percentage: 0 }]);
  };
  const removePillar = (pillar: string) =>
    setPillars(pillars.filter((p) => p.pillar !== pillar));
  const setPercentage = (pillar: string, percentage: number) =>
    setPillars(
      pillars.map((p) => (p.pillar === pillar ? { ...p, percentage } : p)),
    );

  const availablePresets = MANUAL_PILLAR_PRESETS.filter(
    (p) => !pillars.some((d) => d.pillar === p),
  );

  return (
    <div className="space-y-5">
      <div>
        <label className={labelCls}>
          Objetivo principal (selecione um ou mais)
        </label>
        <div className="flex flex-wrap gap-2">
          {MANUAL_OBJECTIVE_OPTIONS.map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => toggleObjective(o)}
              className={chipButtonCls(objectives.includes(o))}
            >
              {o}
            </button>
          ))}
        </div>
      </div>

      {objectives.length > 0 && (
        <div>
          <label className={labelCls}>Objetivo principal do mês</label>
          <select
            value={value.primaryObjective ?? ""}
            onChange={(e) => onChange({ primaryObjective: e.target.value })}
            className={inputCls}
          >
            <option value="">Selecione…</option>
            {objectives.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="border-t border-white/10 pt-4">
        <label className={labelCls}>Pilares de conteúdo</label>
        {availablePresets.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {availablePresets.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => addPillar(p)}
                className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Plus className="mr-1 inline h-3 w-3" />
                {p}
              </button>
            ))}
          </div>
        )}

        <div className="mb-3 flex gap-2">
          <input
            value={newPillar}
            onChange={(e) => setNewPillar(e.target.value)}
            placeholder="Criar pilar personalizado…"
            className={inputCls}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addPillar(newPillar);
                setNewPillar("");
              }
            }}
          />
          <button
            type="button"
            onClick={() => {
              addPillar(newPillar);
              setNewPillar("");
            }}
            className="shrink-0 rounded-lg border border-white/10 px-3 py-2 text-sm text-navy-100/70 hover:bg-white/5 hover:text-white"
          >
            Adicionar
          </button>
        </div>

        <div className="space-y-2">
          {pillars.map((p) => (
            <div
              key={p.pillar}
              className="flex items-center gap-3 rounded-lg border border-white/10 bg-white/5 p-3"
            >
              <span className="flex-1 text-sm text-white">{p.pillar}</span>
              <input
                type="number"
                min={0}
                max={100}
                value={p.percentage}
                onChange={(e) =>
                  setPercentage(p.pillar, Number(e.target.value))
                }
                className="w-20 rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-right text-sm text-white focus:border-emerald-400/60 focus:outline-none"
              />
              <span className="text-xs text-navy-100/40">%</span>
              <button
                type="button"
                onClick={() => removePillar(p.pillar)}
                aria-label={`Remover ${p.pillar}`}
                className="rounded p-1 text-navy-100/30 hover:bg-white/10 hover:text-red-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        {pillars.length > 0 && (
          <p
            className={`mt-2 text-sm font-medium ${isBalanced ? "text-emerald-300" : "text-amber-300"}`}
          >
            Total: {sum.toFixed(0)}%{" "}
            {isBalanced ? "✓" : "— a soma precisa ser 100%"}
          </p>
        )}
      </div>
    </div>
  );
}
