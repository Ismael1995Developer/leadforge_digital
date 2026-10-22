import { z } from "zod";

export const COMMERCIAL_TERMS_V2_VERSION = 2 as const;

export const DOWN_PAYMENT_MODES = ["NONE", "FIXED", "PERCENTAGE"] as const;
export type DownPaymentMode = (typeof DOWN_PAYMENT_MODES)[number];

/**
 * Entrada sobre o setup/avulso (FIX.12). Evolução COMPATÍVEL do snapshot v2:
 * o campo é opcional, então propostas gravadas antes (sem `downPayment`) seguem
 * válidas e significam "sem entrada" (NONE). Valores em centavos/basis points,
 * nunca em ponto flutuante; o valor final da cobrança é calculado no servidor
 * (`resolveInitialCharge`), nunca vem do navegador.
 *
 * `balanceDueDays`: prazo (dias corridos, a partir do aceite/assinatura) do
 * SALDO da entrada. Sem fonte de verdade para esse prazo, ele é declarado aqui,
 * na proposta — nunca inventado em silêncio. Obrigatório quando sobra saldo.
 */
export const downPaymentSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("NONE") }).strict(),
  z
    .object({
      mode: z.literal("FIXED"),
      fixedCents: z.number().int().min(1).max(99_999_999_999),
      balanceDueDays: z.number().int().min(1).max(365).optional(),
    })
    .strict(),
  z
    .object({
      mode: z.literal("PERCENTAGE"),
      percentBps: z.number().int().min(1).max(10_000),
      balanceDueDays: z.number().int().min(1).max(365).optional(),
    })
    .strict(),
]);

export type DownPayment = z.infer<typeof downPaymentSchema>;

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
            /**
             * Desconto Pix EXPLICITAMENTE ativo. Só vale com `true` E
             * `discountBps > 0` (e o Pix habilitado). Snapshot gravado antes
             * desta chave (sem ela) segue a semântica que o formulário sempre
             * teve: `discountBps > 0` significa desconto ligado (o formulário
             * só grava bps quando a caixa está marcada e relê a caixa de
             * `bps > 0`). `false` desliga mesmo com `discountBps` residual.
             */
            discountEnabled: z.boolean().optional(),
          })
          .strict()
          // Normaliza na leitura: desligado => bps 0, flag explícita. A regra de
          // negócio NÃO depende só disso (ver `isPixDiscountActive`).
          .transform(
            (
              pix,
            ): {
              enabled: boolean;
              discountEnabled?: boolean;
              discountBps: number;
            } => {
              const active =
                pix.enabled &&
                pix.discountEnabled !== false &&
                pix.discountBps > 0;
              return {
                enabled: pix.enabled,
                discountEnabled: active,
                discountBps: active ? pix.discountBps : 0,
              };
            },
          ),
        creditCard: z
          .object({
            enabled: z.boolean(),
            maxInstallments: z.number().int().min(1).max(12),
          })
          .strict(),
        boleto: z.object({ enabled: z.boolean() }).strict(),
      })
      .strict(),
    downPayment: downPaymentSchema.optional(),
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

// Tipo de ENTRADA (flag opcional): objetos montados à mão (formulário, testes,
// snapshots antigos) valem; a leitura (`parse`) devolve a forma normalizada.
export type CommercialTermsV2 = z.input<typeof commercialTermsV2Schema>;

type PixTerms = {
  enabled: boolean;
  discountBps?: number;
  discountEnabled?: boolean;
};

/**
 * Desconto Pix ATIVO? Única regra do sistema (proposta pública, painel, PDF,
 * cálculo da cobrança, Invoice e checkout passam por aqui). Sem snapshot v2
 * (propostas v1) NÃO há desconto: não existe configuração explícita.
 */
export function isPixDiscountActive(
  terms: { paymentMethods: { pix: PixTerms } } | null | undefined,
): boolean {
  const pix = terms?.paymentMethods.pix;
  return (
    !!pix &&
    pix.enabled === true &&
    pix.discountEnabled !== false &&
    (pix.discountBps ?? 0) > 0
  );
}

/** Basis points do desconto Pix quando ATIVO; 0 em qualquer outro caso. */
export function activePixDiscountBps(
  terms: { paymentMethods: { pix: PixTerms } } | null | undefined,
): number {
  return isPixDiscountActive(terms)
    ? (terms!.paymentMethods.pix.discountBps ?? 0)
    : 0;
}

export function parseCommercialTermsV2(input: unknown): CommercialTermsV2 {
  return commercialTermsV2Schema.parse(input);
}
