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
