/**
 * Consulta administrativa do catálogo SaaS. Só query de leitura.
 * `pageSize` para em 50. Produto fora das chaves conhecidas é recusado.
 */

import { z } from "zod";

const PRODUCT_KEYS = ["leadforge_flow", "erp_juridico"] as const;

export const organizationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  q: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(1).max(80).optional(),
  ),
  product: z.enum(PRODUCT_KEYS).optional(),
});

/** Id interno. Formato inválido vira 404, sem dizer se a organização existe. */
export const organizationIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{8,40}$/);

export type OrganizationListQuery = z.infer<typeof organizationListQuerySchema>;

// ── Concessões administrativas (Feature-018.3) ─────────────────────────────

/** Data opcional (ISO) ou nula. Valor inválido recusa a requisição inteira. */
const optionalDate = z
  .union([z.string().datetime({ offset: true }), z.null()])
  .optional()
  .transform((value) => (value ? new Date(value) : null));

/** O painel só concede (`active`) ou encerra (`ended`) um pacote. */
export const adminPackageBodySchema = z
  .object({
    productKey: z.enum(PRODUCT_KEYS).default("leadforge_flow"),
    packageCode: z.enum(["plus", "premium"]),
    standing: z.enum(["active", "ended"]),
    periodEndsAt: optionalDate,
  })
  .strict()
  .refine(
    (v) =>
      v.standing === "ended" ||
      v.periodEndsAt === null ||
      v.periodEndsAt.getTime() > Date.now(),
    {
      message: "o fim do período precisa estar no futuro",
      path: ["periodEndsAt"],
    },
  );

export type AdminPackageBody = z.infer<typeof adminPackageBodySchema>;

/**
 * Concessão de módulo (`grant`) não soma métrica; complemento de cota (`add`)
 * exige métrica e quantidade. A chave de idempotência nasce no formulário.
 */
export const adminAddonBodySchema = z
  .object({
    productKey: z.enum(PRODUCT_KEYS).default("leadforge_flow"),
    moduleKey: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9_.-]+$/),
    stack: z.enum(["grant", "add"]),
    metric: z.string().trim().min(1).max(60).nullable().optional(),
    amount: z.number().int().min(1).max(1_000_000).nullable().optional(),
    periodEndsAt: optionalDate,
    idempotencyKey: z
      .string()
      .trim()
      .min(8)
      .max(100)
      .regex(/^[A-Za-z0-9_-]+$/),
  })
  .strict()
  .refine(
    (v) =>
      v.stack === "grant"
        ? v.metric == null && v.amount == null
        : Boolean(v.metric) && v.amount != null,
    { message: "combinação de módulo, métrica e quantidade inválida" },
  );

export type AdminAddonBody = z.infer<typeof adminAddonBodySchema>;
