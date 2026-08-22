import { z } from "zod";

export const COMMERCIAL_TERMS_V2_VERSION = 2 as const;

/**
 * Snapshot versionado dos métodos comerciais permitidos pela proposta.
 * Não conhece Space, checkout ou provedor de pagamento.
 */
export const commercialTermsV2Schema = z
  .object({
    version: z.literal(COMMERCIAL_TERMS_V2_VERSION),
    paymentMethods: z
      .object({
        pix: z
          .object({
            enabled: z.boolean(),
            discountBps: z.number().int().min(0).max(10_000),
          })
          .strict(),
        creditCard: z
          .object({
            enabled: z.boolean(),
            maxInstallments: z.number().int().min(1).max(12),
          })
          .strict(),
        boleto: z.object({ enabled: z.boolean() }).strict(),
      })
      .strict(),
  })
  .strict()
  .superRefine((terms, ctx) => {
    const { pix, creditCard, boleto } = terms.paymentMethods;
    if (!pix.enabled && !creditCard.enabled && !boleto.enabled) {
      ctx.addIssue({
        code: "custom",
        path: ["paymentMethods"],
        message: "Habilite pelo menos um método de pagamento",
      });
    }
  });

export type CommercialTermsV2 = z.infer<typeof commercialTermsV2Schema>;

export function parseCommercialTermsV2(input: unknown): CommercialTermsV2 {
  return commercialTermsV2Schema.parse(input);
}
