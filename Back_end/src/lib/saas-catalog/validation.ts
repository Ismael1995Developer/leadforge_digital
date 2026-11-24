/**
 * Consulta administrativa do catálogo SaaS. Só query de leitura.
 * `pageSize` para em 50. Produto fora das chaves conhecidas é recusado.
 */

import { z } from "zod";
import { MAX_ADDON_UNITS } from "./publication";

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

// ── Edição de oferta (Feature-018.4) ───────────────────────────────────────

const CENTS = z.number().int().min(1).max(10_000_000);
const PACKAGE_KEY = z.enum(["free", "plus", "premium"]);
const PLAIN_KEY = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9_.-]+$/);

/** Liga/desliga o cadastro Free (019.4): só a ação e o motivo escrito. */
export const signupAccessBodySchema = z
  .object({
    action: z.enum(["enable", "disable"]),
    reason: z.string().trim().min(10).max(300),
    confirmCommercial: z.boolean().optional(),
    effectiveFrom: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

/**
 * Política de trial (048.3): ligar com os dias da versão ou com 1 a 90 dias,
 * ou desligar; motivo escrito e vigência futura opcional.
 */
export const trialPolicyBodySchema = z
  .object({
    enabled: z.boolean(),
    durationDays: z.number().int().min(1).max(90).nullable().optional(),
    reason: z.string().trim().min(10).max(300),
    effectiveFrom: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

/** Chave de produto na URL. Fora da lista conhecida vira 404 no controller. */
export const offerProductKeySchema = z.enum(PRODUCT_KEYS);

/**
 * Patch estrito: preço de Plus/Premium, itens (módulos que já existem no
 * catálogo da versão) e cotas já existentes. `stage`,
 * módulo novo, pacote novo ou qualquer outro campo são recusados.
 */
const offerPatchObjectSchema = z
  .object({
    baseVersionId: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_-]{8,40}$/),
    reason: z.string().trim().min(10).max(300),
    /** `approved` = preço comercial; exige `confirmCommercial: true`. */
    stage: z.enum(["internal_test", "approved"]).optional(),
    confirmCommercial: z.boolean().optional(),
    pricing: z
      .object({
        // Basic pago (028.2): preço do Basic, ou `null` para voltar a gratuito.
        free: z
          .object({
            monthlyCents: CENTS,
            yearlyCents: CENTS.nullable().optional(),
          })
          .strict()
          .nullable()
          .optional(),
        plus: z
          .object({
            monthlyCents: CENTS,
            yearlyCents: CENTS.nullable().optional(),
          })
          .strict()
          .optional(),
        premium: z
          .object({
            monthlyCents: CENTS,
            yearlyCents: CENTS.nullable().optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    // Serviços de cobrança única (029.4): definição por chave, ou null.
    services: z
      .record(
        z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
        z
          .object({
            label: z.string().trim().min(2).max(60),
            amountCents: CENTS,
            packages: z.array(PACKAGE_KEY).min(1).max(3),
          })
          .strict()
          .nullable(),
      )
      .refine((value) => Object.keys(value).length <= 30, {
        message: "no máximo 30 serviços por edição",
      })
      .optional(),
    // Recursos extras (029): definição por chave, ou null para remover.
    addons: z
      .record(
        z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
        z
          .object({
            stack: z.enum(["grant", "add"]),
            moduleKey: PLAIN_KEY,
            label: z.string().trim().min(2).max(60).optional(),
            metric: PLAIN_KEY.optional(),
            amount: z.number().int().min(1).max(1_000_000_000).optional(),
            // 042.3: unidades por cliente e cobrança proporcional imediata.
            maxUnits: z.number().int().min(1).max(MAX_ADDON_UNITS).optional(),
            immediate: z.boolean().optional(),
            // Essencial (`free`) entra quando é pago (028.2); quem decide é o
            // núcleo (`parseAddons`), que conhece o preço da versão (Bug-040).
            packages: z.array(PACKAGE_KEY).min(1).max(3),
            monthlyCents: CENTS,
            yearlyCents: CENTS.nullable().optional(),
          })
          .strict()
          .nullable(),
      )
      .refine((value) => Object.keys(value).length <= 30, {
        message: "no máximo 30 recursos extras por edição",
      })
      .optional(),
    modules: z
      .partialRecord(
        PACKAGE_KEY,
        z
          .object({
            add: z.array(PLAIN_KEY).max(20).optional(),
            remove: z.array(PLAIN_KEY).max(20).optional(),
          })
          .strict(),
      )
      .optional(),
    // Zod 4: `record` com chave enum é exaustivo; o patch é parcial.
    limits: z
      .partialRecord(
        PACKAGE_KEY,
        z.record(
          PLAIN_KEY,
          z.record(PLAIN_KEY, z.number().int().min(0).max(1_000_000_000)),
        ),
      )
      .optional(),
  })
  .strict();

const hasEdit = (v: {
  pricing?: unknown;
  addons?: unknown;
  services?: unknown;
  limits?: unknown;
  modules?: unknown;
  stage?: unknown;
}) =>
  v.pricing !== undefined ||
  v.addons !== undefined ||
  v.services !== undefined ||
  v.limits !== undefined ||
  v.modules !== undefined ||
  v.stage !== undefined;

export const offerPatchBodySchema = offerPatchObjectSchema.refine(hasEdit, {
  message: "informe preço, itens, limites ou etapa",
});

export type OfferPatchBody = z.infer<typeof offerPatchBodySchema>;

/** Rascunho da oferta (022.2): o patch + etapa + vigência, sem efeito até publicar. */
export const offerDraftBodySchema = offerPatchObjectSchema
  .omit({ confirmCommercial: true })
  .extend({
    effectiveFrom: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .strict()
  .refine(hasEdit, { message: "informe preço, itens, limites ou etapa" });

export const offerDraftPublishSchema = z
  .object({ confirmCommercial: z.boolean().optional() })
  .strict();
