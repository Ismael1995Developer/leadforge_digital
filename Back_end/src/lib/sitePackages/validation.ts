/**
 * Schemas de validação (Zod) do módulo "Combos Site" — fonte única de
 * verdade pra API do painel e (parcialmente) pro form via zodResolver.
 */

import { z } from "zod";
import { isHttpUrl } from "@backend/lib/shared/url";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

/** URL de destino de um CTA: http(s) absoluta ou caminho relativo do próprio
 *  site (`/rota`) — nunca `//host` (scheme-relative, redireciona pra fora
 *  como se fosse externo) nem esquemas como `javascript:`/`data:`. */
const optUrl = (max = 500) =>
  z.preprocess(
    emptyToUndef,
    z
      .string()
      .trim()
      .max(max)
      .refine(
        (v) => isHttpUrl(v) || (v.startsWith("/") && !v.startsWith("//")),
        {
          message:
            "URL inválida — use http://, https:// ou um caminho como /pagina",
        },
      )
      .optional(),
  );

const stringList = (max = 40, maxItems = 30) =>
  z
    .array(z.string().trim().min(1).max(max))
    .max(maxItems)
    .optional()
    .default([]);

const compositionSchema = z
  .array(
    z.object({
      label: z.string().trim().min(1).max(80),
      value: z.number().finite(),
    }),
  )
  .max(30)
  .optional()
  .default([]);

const sitePackageObject = z.object({
  category: z.enum(["WHATSAPP_IA", "PACOTES_DIGITAIS"], {
    error: "Selecione a categoria",
  }),
  // Onde o pacote aparece publicamente — independente da categoria acima
  // (ver comentário no model SitePackage). Vazio é um estado válido: o
  // pacote existe no painel mas não aparece em nenhuma página ainda.
  placements: z
    .array(z.enum(["WHATSAPP_AI", "PACKAGES", "HOME"]))
    .max(3)
    .optional()
    .default([]),
  name: z.string().trim().min(2, "Informe o nome do pacote").max(120),
  shortDescription: optStr(200),
  commercialDescription: optStr(2000),
  comboId: optStr(60),
  useComboPrice: z.boolean().optional().default(false),
  priceOverride: z.number().positive().max(1_000_000).optional(),
  pricePeriod: z
    .enum(["MONTHLY", "YEARLY", "ONE_TIME"])
    .optional()
    .default("MONTHLY"),
  pricePerUser: z.number().positive().max(1_000_000).optional(),
  minUsers: z.number().int().positive().max(1000).optional(),
  priceNote: optStr(200),
  badge: optStr(60),
  highlighted: z.boolean().optional().default(false),
  ctaLabel: z.string().trim().min(2, "Informe o texto do botão").max(80),
  ctaType: z
    .enum(["MERCADO_PAGO", "TRIAL", "PROPOSAL", "CUSTOM_URL"])
    .optional()
    .default("PROPOSAL"),
  destinationUrl: optUrl(500),
  trialDays: z.number().int().positive().max(90).optional(),
  benefits: stringList(160, 30),
  tools: stringList(80, 30),
  composition: compositionSchema,
  additionalText: optStr(500),
  promoStartsAt: optStr(40),
  promoEndsAt: optStr(40),
  active: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(0).max(9999).optional().default(0),
});

/** Regras cruzadas: preço do Combo exige Combo vinculado; link personalizado
 *  exige destino; checkout de verdade exige algum preço resolvível. */
function withCrossValidation<T extends z.ZodObject<z.ZodRawShape>>(schema: T) {
  return schema.superRefine((data, ctx) => {
    const d = data as {
      useComboPrice?: boolean;
      comboId?: string;
      priceOverride?: number;
      ctaType?: string;
      destinationUrl?: string;
    };
    if (d.useComboPrice && !d.comboId) {
      ctx.addIssue({
        code: "custom",
        path: ["comboId"],
        message: "Selecione um Combo para usar o preço dele.",
      });
    }
    if (d.ctaType === "CUSTOM_URL" && !d.destinationUrl) {
      ctx.addIssue({
        code: "custom",
        path: ["destinationUrl"],
        message: "Informe o link de destino para este tipo de CTA.",
      });
    }
    if (d.ctaType === "MERCADO_PAGO" && !d.useComboPrice && !d.priceOverride) {
      ctx.addIssue({
        code: "custom",
        path: ["priceOverride"],
        message:
          "Checkout via Mercado Pago exige um preço (do Combo ou personalizado).",
      });
    }
  });
}

export const createSitePackageSchema = withCrossValidation(sitePackageObject);
export const updateSitePackageSchema = withCrossValidation(
  sitePackageObject.partial(),
);

export type SitePackageCreateInput = z.infer<typeof createSitePackageSchema>;
export type SitePackageUpdateInput = z.infer<typeof updateSitePackageSchema>;
