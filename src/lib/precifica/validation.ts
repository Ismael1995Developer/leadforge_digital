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

/**
 * Inteiro positivo opcional (minutos, horas, dias, centavos). Vazio vira
 * `undefined` — "não mexeu neste campo" —, nunca 0: zero hora de garantia ou
 * zero de planejamento são configurações válidas de digitar por engano e
 * desastrosas de aplicar, então o piso é 1 e o vazio não escreve nada.
 */
const positiveIntOpt = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === "" || v == null ? undefined : Number(v)),
    z.number().int().min(min).max(max).optional(),
  );

/**
 * Lista de opções de um seletor. Ordenada e sem repetição ao sair daqui — a
 * UI não precisa reordenar e o admin não consegue cadastrar "2h, 2h, 3h".
 * Lista vazia é recusada: um seletor sem opção nenhuma não tem o que exibir.
 */
const presetList = (min: number, max: number) =>
  z.preprocess(
    (v) => (v == null ? undefined : v),
    z
      .array(z.number().int().min(min).max(max))
      .min(1, "Informe ao menos uma opção")
      .max(12, "Máximo de 12 opções")
      .transform((values) => [...new Set(values)].sort((a, b) => a - b))
      .optional(),
  );

// --------------------------- Parâmetros globais ---------------------------
/**
 * Duas telas gravam neste mesmo schema, de forma complementar: a aba
 * "Parâmetros" manda os seis campos de preço abaixo e nenhum de operação; a
 * aba "Operação" manda os doze de tickets/projetos e nenhum de preço.
 *
 * Por isso os de preço também são OPCIONAIS. Enquanto eram obrigatórios, a
 * aba Operação recebia 400 "Dados inválidos." em toda tentativa de salvar —
 * ela nunca enviou `defaultMargin` e companhia, porque não os gerencia.
 *
 * Campo ausente significa "não mexi nisto" e nunca é gravado
 * (ver `updatePricingSettings`); as validações que cruzam campos rodam sobre
 * o valor MESCLADO com o que já está salvo, não sobre o payload cru.
 */
export const pricingSettingsSchema = z.object({
  productiveHoursMonth: num
    .pipe(z.number().nonnegative("Horas não podem ser negativas"))
    .optional(),
  defaultMargin: fraction.optional(),
  minimumMargin: fraction.optional(),
  operationalReserve: fraction.optional(),
  defaultTaxRate: fraction.optional(),
  defaultCommission: fraction.optional(),
  // Seletor fixo de arredondamento do preço final (sem valor livre).
  roundingMode: z.enum(["NONE", "MULT_5", "MULT_10", "EVEN", "ODD"]).optional(),
  // LEGADO: múltiplos de N reais — aceito por compatibilidade, não usado
  // pelo motor (substituído por roundingMode).
  roundingRule: z.preprocess(
    (v) => (v === "" || v == null ? undefined : Number(v)),
    z.number().int().min(0).max(1000).optional(),
  ),

  // ---- Operação de Tickets e Projetos ----
  // Todos opcionais: a tela de parâmetros de preço continua podendo salvar
  // sem enviá-los, e o que não vier fica como está (ver updatePricingSettings).
  ticketOpenExposureLimitCents: positiveIntOpt(1, 100_000_000), // até R$ 1.000.000
  ticketTriageSlaHours: positiveIntOpt(1, 720), // até 30 dias
  ticketTriagePresetHours: presetList(1, 720),
  ticketEstimatePresetMinutes: presetList(1, 100_000),
  taskEstimateMaxMinutes: positiveIntOpt(1, 100_000),
  planningDefaultMinutes: positiveIntOpt(1, 100_000),
  planningMaxMinutes: positiveIntOpt(1, 100_000),
  planningPresetMinutes: presetList(1, 100_000),
  betaReserveDefaultMinutes: positiveIntOpt(1, 100_000),
  betaReservePresetMinutes: presetList(1, 100_000),
  warrantyDefaultDays: positiveIntOpt(1, 3650), // até 10 anos
  warrantyPresetDays: presetList(1, 3650),
});

export type PricingSettingsInput = z.infer<typeof pricingSettingsSchema>;
