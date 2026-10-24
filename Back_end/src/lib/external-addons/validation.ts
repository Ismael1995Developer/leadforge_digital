import { z } from "zod";
import {
  BOLTEN_CATALOG,
  BOLTEN_PROVIDER,
  boltenCatalogEntry,
  isBoltenProvider,
  usesBoltenNamespace,
} from "./bolten-catalog";
import { providerMappingIssue } from "@backend/lib/provedores/mapping";

const numberFromInput = (value: unknown): unknown => {
  if (value === "" || value === null || value === undefined) return undefined;
  if (typeof value === "number") return value;
  const text = String(value).trim();
  const normalized = text.includes(",")
    ? text.replace(/\./g, "").replace(",", ".")
    : text;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : value;
};

const optionalMoney = z.preprocess(
  (value) => (value === "" || value === null ? null : numberFromInput(value)),
  z.number().nonnegative().nullable().optional(),
);

export const externalAddonObject = z.object({
  internalName: z.string().trim().min(2).max(180),
  commercialName: z.string().trim().min(2).max(180),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use letras, numeros e hifens."),
  description: z.string().trim().max(5000).nullable().optional(),
  provider: z.string().trim().min(2).max(80),
  featureKey: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(120)
    .regex(
      /^[a-z0-9]+(?:[._-][a-z0-9]+)+$/,
      "Use uma capability estavel, como analytics.traffic.",
    ),
  active: z.boolean().optional(),
  costAmount: z.preprocess(numberFromInput, z.number().nonnegative()),
  costCurrency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Informe o codigo ISO de 3 letras."),
  exchangeRateToBRL: z.preprocess(
    numberFromInput,
    z.number().positive("O cambio deve ser maior que zero."),
  ),
  costBillingMode: z.enum([
    "MONTHLY_FIXED",
    "PER_CLIENT_MONTHLY",
    "PER_UNIT_MONTHLY",
    "ONE_TIME",
    "MONTHLY_FIXED_WITH_CAPACITY",
  ]),
  targetMarginPercent: z.preprocess(numberFromInput, z.number().min(0).lt(100)),
  manualSalePrice: optionalMoney,
  saleBillingPeriod: z.enum(["MONTHLY", "YEARLY", "ONE_TIME"]),
  planName: z.string().trim().max(80).nullable().optional(),
  capacityUnits: z.preprocess(
    (value) => (value === "" || value === null ? null : numberFromInput(value)),
    z.number().int().positive().nullable().optional(),
  ),
  capacityUnit: z.enum(["CHANNEL", "CLIENT", "SEAT"]).nullable().optional(),
});

/**
 * Catálogo Bolten fechado: o prefixo `bolten.` só aceita as chaves de
 * `BOLTEN_CATALOG`, o provider BOLTEN só aceita essas chaves, e o modo de
 * cobrança é o do catálogo — é ele que diz o que a `quantity` conta (usuário
 * no CRM, projeto nas demais). Custo, margem e preço continuam livres.
 */
function refineBoltenCatalog(
  value: z.infer<typeof externalAddonObject>,
  ctx: z.RefinementCtx,
): void {
  const entry = boltenCatalogEntry(value.featureKey);
  const boltenProvider = isBoltenProvider(value.provider);
  if (!entry) {
    if (usesBoltenNamespace(value.featureKey) || boltenProvider) {
      ctx.addIssue({
        code: "custom",
        path: ["featureKey"],
        message: `Recurso Bolten fora do catálogo. Use: ${BOLTEN_CATALOG.map(
          (item) => item.featureKey,
        ).join(", ")}.`,
      });
    }
    return;
  }
  if (!boltenProvider) {
    ctx.addIssue({
      code: "custom",
      path: ["provider"],
      message: `A capability ${entry.featureKey} é do fornecedor ${BOLTEN_PROVIDER}.`,
    });
  }
  if (value.costBillingMode !== entry.costBillingMode) {
    ctx.addIssue({
      code: "custom",
      path: ["costBillingMode"],
      message:
        entry.unit === "SEAT"
          ? "Este recurso Bolten é cobrado por usuário (por unidade/mês)."
          : "Este recurso Bolten é cobrado por projeto (por cliente/mês).",
    });
  }
}

export const createExternalAddonSchema = externalAddonObject.superRefine(
  (value, ctx) => {
    if (value.costCurrency === "BRL" && value.exchangeRateToBRL !== 1) {
      ctx.addIssue({
        code: "custom",
        path: ["exchangeRateToBRL"],
        message: "Para custos em BRL, o cambio deve ser 1.",
      });
    }
    refineBoltenCatalog(value, ctx);
    // Provider registrado no Provider Framework: lista fechada e chave neutra;
    // provider não registrado segue válido (catálogo só de custo).
    const mapping = providerMappingIssue(value);
    if (mapping) {
      ctx.addIssue({
        code: "custom",
        path: [mapping.path],
        message: mapping.message,
      });
    }
    // Sem capacidade o rateio por unidade seria divisão por zero — o custo
    // alocado viraria 0 e contaminaria preço de serviço e proposta em
    // silêncio. Exigir aqui é mais barato que descobrir depois na proposta.
    if (value.costBillingMode === "MONTHLY_FIXED_WITH_CAPACITY") {
      if (!value.capacityUnits) {
        ctx.addIssue({
          code: "custom",
          path: ["capacityUnits"],
          message:
            "Informe a capacidade total do plano (ex.: 30) para ratear o custo.",
        });
      }
      if (!value.capacityUnit) {
        ctx.addIssue({
          code: "custom",
          path: ["capacityUnit"],
          message: "Informe a unidade da capacidade (ex.: canais).",
        });
      }
    }
  },
);

export const updateExternalAddonSchema = externalAddonObject.partial();

export type ExternalAddonCreateInput = z.infer<
  typeof createExternalAddonSchema
>;
export type ExternalAddonUpdateInput = z.infer<
  typeof updateExternalAddonSchema
>;
