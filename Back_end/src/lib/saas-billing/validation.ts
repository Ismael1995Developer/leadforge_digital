import { z } from "zod";
import { BILLING_CYCLES, PRICED_PACKAGE_CODES } from "./types";

/**
 * Corpo aceito para assinar. `.strict()` recusa qualquer campo extra, em
 * especial valor, moeda, desconto ou período: o preço nunca vem do cliente.
 * "free" (Basic) só é assinável quando a versão da oferta lhe dá preço
 * (Feature-028.2); sem preço, `priceCharge` recusa.
 */
export const subscribeInputSchema = z
  .object({
    productKey: z.enum(["leadforge_flow", "erp_juridico"]),
    packageCode: z.enum(PRICED_PACKAGE_CODES),
    billingCycle: z.enum(BILLING_CYCLES),
  })
  .strict();

export type SubscribeInput = z.infer<typeof subscribeInputSchema>;

/** Chave que o navegador repete no duplo clique. Só caracteres seguros. */
export const idempotencyKeySchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{16,100}$/);

const hash = z.string().regex(/^[0-9a-f]{64}$/);

/** Contratar: pacote e ciclo, a prova da cotação e o aceite. Nada de valor. */
export const subscribeRequestSchema = subscribeInputSchema.extend({
  /** Cupom digitado (Feature-038.3). Só o código: o desconto é do servidor. */
  cupom: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{3,40}$/)
    .optional(),
  quote: z
    .object({
      hash,
      issuedAt: z.string().datetime({ offset: true }),
    })
    .strict(),
  consent: z
    .object({
      accepted: z.literal(true),
      termsVersion: z.string().min(1).max(60),
    })
    .strict(),
});

export type SubscribeRequest = z.infer<typeof subscribeRequestSchema>;

export const simulateRequestSchema = z
  .object({
    subscriptionId: z.string().regex(/^[a-zA-Z0-9_-]{8,40}$/),
    result: z.enum(["approved", "pending", "rejected"]),
  })
  .strict();

export type SimulateRequest = z.infer<typeof simulateRequestSchema>;

const cuid = z.string().regex(/^[a-zA-Z0-9_-]{8,40}$/);
const refundText = z.string().trim().min(10).max(500);

/** Pedido de estorno do titular (022.7): a organização vem da sessão. */
export const holderRefundRequestSchema = z
  .object({
    chargeId: cuid,
    reason: refundText,
    idempotencyKey: z.string().trim().min(8).max(80),
  })
  .strict();

/** Pedido de estorno aberto pelo Master em nome do cliente. */
export const masterRefundRequestSchema = z
  .object({
    chargeId: cuid,
    reason: refundText,
    amountCents: z.number().int().min(1).max(100_000_000).optional(),
    idempotencyKey: z.string().trim().min(8).max(80),
  })
  .strict();

/** Botão "Estornar" da Gestão SaaS (033.A9): a cobrança vem da rota; só motivo e chave. */
export const masterChargeRefundSchema = z
  .object({
    reason: refundText,
    idempotencyKey: z.string().trim().min(8).max(80),
  })
  .strict();

export const refundDecisionSchema = z
  .object({
    decision: z.enum(["approve", "deny"]),
    note: refundText,
  })
  .strict();

export const refundListQuerySchema = z.object({
  status: z
    .enum([
      "requested",
      "approved",
      "executing",
      "confirmed",
      "failed",
      "denied",
    ])
    .optional(),
});

const subscriptionIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{8,40}$/);
const addonKeySchema = z.string().regex(/^[a-z][a-z0-9_]{1,59}$/);
const quoteProofSchema = z
  .object({ hash, issuedAt: z.string().datetime({ offset: true }) })
  .strict();
const consentSchema = z
  .object({
    accepted: z.literal(true),
    termsVersion: z.string().min(1).max(60),
  })
  .strict();

/**
 * Pedido de mudança de plano ou de complemento (D21, D26). Nunca carrega valor,
 * moeda, desconto nem organização: a cotação é refeita no servidor. Remover e
 * desfazer não mudam preço e não levam cotação.
 */
export const changeRequestSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("plan_change"),
      subscriptionId: subscriptionIdSchema,
      toPackage: z.enum(PRICED_PACKAGE_CODES),
      quote: quoteProofSchema,
      consent: consentSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("plan_change_cancel"),
      subscriptionId: subscriptionIdSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("addon_add"),
      subscriptionId: subscriptionIdSchema,
      addonKey: addonKeySchema,
      quote: quoteProofSchema,
      consent: consentSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("addon_remove"),
      subscriptionId: subscriptionIdSchema,
      addonKey: addonKeySchema,
    })
    .strict(),
]);

export type ChangeRequest = z.infer<typeof changeRequestSchema>;

export const changeQuoteQuerySchema = z
  .object({
    subscriptionId: subscriptionIdSchema,
    action: z.enum(["plan_change", "addon_add"]),
    target: addonKeySchema,
  })
  .strict();

export type ChangeQuoteQuery = z.infer<typeof changeQuoteQuerySchema>;

const organizationIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{8,40}$/);
const productKeySchema = z.enum(["leadforge_flow", "erp_juridico"]);
const reasonSchema = z.string().trim().min(10).max(300);

/**
 * Administração das transições (Master). Simular não escreve. Agendar e
 * cancelar levam motivo escrito e `Idempotency-Key`. A versão de destino NÃO
 * vem do corpo: é sempre o alvo de migração liberado, lido no servidor.
 */
export const adminTransitionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("simulate"),
      productKey: productKeySchema,
      organizationIds: z.array(organizationIdSchema).min(1).max(50),
    })
    .strict(),
  z
    .object({
      action: z.literal("schedule"),
      productKey: productKeySchema,
      organizationIds: z.array(organizationIdSchema).min(1).max(50),
      reason: reasonSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("cancel"),
      transitionId: z.string().regex(/^[a-zA-Z0-9_-]{8,40}$/),
      reason: reasonSchema,
    })
    .strict(),
  // Free (sem assinatura): aplicação explícita, sem cobrança (Feature-015.6.3).
  z
    .object({
      action: z.literal("apply"),
      transitionId: z.string().regex(/^[a-zA-Z0-9_-]{8,40}$/),
      reason: reasonSchema,
    })
    .strict(),
]);

export type AdminTransitionRequest = z.infer<typeof adminTransitionSchema>;

/** Liberação de versão (Master). Fechada em produção. */
export const adminReleaseSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("release"),
      productKey: productKeySchema,
      channel: z.enum(["signup_default", "migration_target"]),
      offerVersionId: z.string().regex(/^[a-zA-Z0-9_-]{8,40}$/),
      reason: reasonSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("withdraw"),
      productKey: productKeySchema,
      channel: z.enum(["signup_default", "migration_target"]),
      reason: reasonSchema,
    })
    .strict(),
]);

export type AdminReleaseRequest = z.infer<typeof adminReleaseSchema>;

/** O titular aceita o preço maior de uma transição proposta (D29). */
export const acceptTransitionSchema = z
  .object({
    transitionId: z.string().regex(/^[a-zA-Z0-9_-]{8,40}$/),
    quote: z.object({ hash }).strict(),
    consent: consentSchema,
  })
  .strict();

export type AcceptTransitionRequest = z.infer<typeof acceptTransitionSchema>;
