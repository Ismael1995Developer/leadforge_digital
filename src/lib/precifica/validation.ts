/**
 * Schemas Zod do módulo LeadForge Precifica (Fase 1) — fonte única para API e
 * formulários. Percentuais são recebidos como FRAÇÃO (0-1) já convertida pela
 * UI, exceto onde indicado.
 */

import { z } from "zod";

/** Número monetário/decimal (aceita "1.234,56" pt-BR ou número puro). */
const num = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n =
    typeof v === "number"
      ? v
      : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number());

/** Fração 0-1 (percentual já dividido por 100 pela UI). */
const fraction = z.preprocess(
  (v) => {
    if (v === "" || v === null || v === undefined) return undefined;
    const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
    return Number.isFinite(n) ? n : undefined;
  },
  z.number().min(0, "Não pode ser negativo").max(1, "Use fração entre 0 e 1"),
);

// --------------------------- Parâmetros globais ---------------------------
export const pricingSettingsSchema = z.object({
  productiveHoursMonth: num.pipe(
    z.number().nonnegative("Horas não podem ser negativas"),
  ),
  defaultMargin: fraction,
  minimumMargin: fraction,
  operationalReserve: fraction,
  defaultTaxRate: fraction,
  defaultCommission: fraction,
  // Seletor fixo de arredondamento do preço final (sem valor livre).
  roundingMode: z.enum(["NONE", "MULT_5", "MULT_10", "EVEN", "ODD"]).optional(),
  // LEGADO: múltiplos de N reais — aceito por compatibilidade, não usado
  // pelo motor (substituído por roundingMode).
  roundingRule: z.preprocess(
    (v) => (v === "" || v == null ? undefined : Number(v)),
    z.number().int().min(0).max(1000).optional(),
  ),
});

export type PricingSettingsInput = z.infer<typeof pricingSettingsSchema>;
