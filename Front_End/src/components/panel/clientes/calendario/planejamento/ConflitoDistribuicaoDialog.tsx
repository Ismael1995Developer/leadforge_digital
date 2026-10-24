"use client";

import { AlertTriangle } from "lucide-react";
import {
  CONFLICT_OPTION_LABELS,
  type ConflictRelaxationOption,
  type DistributionConflict,
} from "@backend/lib/planejamento-editorial/manual-types";
import { FORMAT_LABELS } from "@backend/lib/planejamento-editorial/types";

interface ConflitoDistribuicaoDialogProps {
  conflict: DistributionConflict;
  onSelect: (option: ConflictRelaxationOption) => void;
}

/**
 * Mostrado quando o motor sem IA não consegue cumprir as regras
 * simultaneamente (Etapa "Prioridade das regras" — nunca salva
 * automaticamente, sempre mostra o conflito e as opções de ajuste).
 */
export function ConflitoDistribuicaoDialog({
  conflict,
  onSelect,
}: ConflitoDistribuicaoDialogProps) {
  return (
    <div className="space-y-4 py-4">
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-400">
          <AlertTriangle className="h-7 w-7" />
        </div>
        <p className="max-w-md text-sm text-navy-100/70">{conflict.message}</p>
      </div>

      {conflict.shortfalls.length > 0 && (
        <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-3">
          {conflict.shortfalls.map((s) => (
            <p key={s.format} className="text-xs text-amber-200">
              {FORMAT_LABELS[s.format]}: {s.scheduled} de {s.needed} encaixados
            </p>
          ))}
        </div>
      )}

      <div className="space-y-2">
        {conflict.suggestions.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => onSelect(option)}
            className={`flex w-full items-center justify-center rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors ${
              option === "cancelar"
                ? "border-white/10 text-navy-100/70 hover:bg-white/5 hover:text-white"
                : "border-emerald-400/30 bg-emerald-400/10 text-emerald-200 hover:bg-emerald-400/20"
            }`}
          >
            {CONFLICT_OPTION_LABELS[option]}
          </button>
        ))}
      </div>
    </div>
  );
}
