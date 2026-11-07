import { z } from "zod";
import { BILLING_CYCLES, PRICED_PACKAGE_CODES } from "./types";

/**
 * Corpo aceito para assinar. `.strict()` recusa qualquer campo extra, em
 * especial valor, moeda, desconto ou período: o preço nunca vem do cliente.
 * "free" não é pacote assinável.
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
