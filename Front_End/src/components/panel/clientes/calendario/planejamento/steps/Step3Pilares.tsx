"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { PILLAR_PRESETS } from "@backend/lib/planejamento-editorial/types";
import type {
  PilaresAnswers,
  PillarDistribution,
} from "@backend/lib/planejamento-editorial/types";
import { inputCls, labelCls } from "../formClasses";

interface Step3Props {
  value: Partial<PilaresAnswers>;
  onChange: (value: Partial<PilaresAnswers>) => void;
}

/** Distribuição sugerida quando o usuário ainda não escolheu nenhum pilar. */
const SUGGESTED_DEFAULT: PillarDistribution[] = [
  { pillar: "Educativo", percentage: 30 },
  { pillar: "Comercial", percentage: 25 },
  { pillar: "Relacionamento", percentage: 20 },
  { pillar: "Autoridade", percentage: 15 },
  { pillar: "Datas sazonais", percentage: 10 },
];

export function Step3Pilares({ value, onChange }: Step3Props) {
  const distribution = value.distribution ?? [];
  const [newPillar, setNewPillar] = useState("");

  const sum = distribution.reduce((s, d) => s + (d.percentage || 0), 0);
  const isBalanced = Math.abs(sum - 100) <= 0.01;

  const setDistribution = (next: PillarDistribution[]) =>
    onChange({ distribution: next });

  const addPillar = (pillar: string) => {
    if (!pillar.trim() || distribution.some((d) => d.pillar === pillar)) return;
    setDistribution([...distribution, { pillar, percentage: 0 }]);
  };

  const removePillar = (pillar: string) => {
    setDistribution(distribution.filter((d) => d.pillar !== pillar));
  };

  const setPercentage = (pillar: string, percentage: number) => {
    setDistribution(
      distribution.map((d) => (d.pillar === pillar ? { ...d, percentage } : d)),
    );
  };

  const applySuggested = () => setDistribution(SUGGESTED_DEFAULT);

  const availablePresets = PILLAR_PRESETS.filter(
    (p) => !distribution.some((d) => d.pillar === p),
  );

  return (
    <div className="space-y-5">
      {distribution.length === 0 && (
        <button
          type="button"
          onClick={applySuggested}
          className="rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-400/20"
        >
          Usar distribuição sugerida
        </button>
      )}

      {availablePresets.length > 0 && (
        <div>
          <label className={labelCls}>Adicionar pilar</label>
          <div className="flex flex-wrap gap-2">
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
        </div>
      )}

      <div className="flex gap-2">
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
        {distribution.map((d) => (
          <div
            key={d.pillar}
            className="flex items-center gap-3 rounded-lg border border-white/10 bg-white/5 p-3"
          >
            <span className="flex-1 text-sm text-white">{d.pillar}</span>
            <input
              type="number"
              min={0}
              max={100}
              value={d.percentage}
              onChange={(e) => setPercentage(d.pillar, Number(e.target.value))}
              className="w-20 rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-right text-sm text-white focus:border-emerald-400/60 focus:outline-none"
            />
            <span className="text-xs text-navy-100/40">%</span>
            <button
              type="button"
              onClick={() => removePillar(d.pillar)}
              aria-label={`Remover ${d.pillar}`}
              className="rounded p-1 text-navy-100/30 hover:bg-white/10 hover:text-red-300"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>

      {distribution.length > 0 && (
        <p
          className={`text-sm font-medium ${isBalanced ? "text-emerald-300" : "text-amber-300"}`}
        >
          Total: {sum.toFixed(0)}%{" "}
          {isBalanced ? "✓" : "— a soma precisa ser 100%"}
        </p>
      )}
    </div>
  );
}
