import { z } from "zod";

export const MARKETPLACE_CATEGORIES = [
  "Inteligência artificial",
  "Ferramentas jurídicas",
  "Especialidades jurídicas",
  "Gestão financeira",
  "Gestão de documentos",
  "Relacionamento",
  "Produtividade",
  "Integrações",
  "Automação",
  "Armazenamento",
  "Monitoramento",
] as const;

const availability = z.enum([
  "draft",
  "in_development",
  "private_beta",
  "public_beta",
  "coming_soon",
  "published",
  "temporarily_unavailable",
  "discontinued",
  "archived",
]);

const cents = z.number().int().min(0).max(10_000_000).nullable();

export const moduleWriteSchema = z
  .object({
    productKey: z.enum(["erp_juridico", "leadforge_flow"]),
    moduleKey: z
      .string()
      .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/)
      .max(80),
    slug: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(80),
    commercialName: z.string().trim().min(2).max(80),
    shortDescription: z.string().trim().min(2).max(240),
    category: z.string().trim().min(2).max(60),
    availability,
    visible: z.boolean(),
    monthlyCents: cents,
    yearlyCents: cents,
    priceStage: z.enum(["draft", "internal_test", "approved"]),
    limits: z
      .array(
        z
          .object({
            metric: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/),
            included: z.number().int().min(0).max(1_000_000_000),
            unlimited: z.boolean(),
          })
          .strict(),
      )
      .max(12),
    reason: z.string().trim().min(8).max(500),
    purchasable: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.purchasable === true) {
      ctx.addIssue({
        code: "custom",
        message: "Contratação real ainda não está habilitada.",
        path: ["purchasable"],
      });
    }
    if (value.priceStage === "approved" && value.monthlyCents === null) {
      ctx.addIssue({
        code: "custom",
        message: "Preço aprovado precisa de um valor mensal.",
      });
    }
  });

export const modulePublishSchema = z
  .object({
    productKey: z.enum(["erp_juridico", "leadforge_flow"]),
    moduleKey: z.string().min(3).max(80),
    reason: z.string().trim().min(8).max(500),
  })
  .strict();

export const usageCommandSchema = z
  .object({
    organizationId: z.string().trim().min(1).max(80),
    productKey: z.enum(["erp_juridico", "leadforge_flow"]),
    moduleKey: z.string().trim().min(3).max(80),
    metric: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/),
    cycleKey: z.string().regex(/^[0-9]{4}-[0-9]{2}$/),
    included: z.number().int().min(0).max(1_000_000_000),
    unlimited: z.boolean(),
    action: z.enum(["reserve", "confirm", "release", "renew"]),
    amount: z.number().int().min(0).max(1_000_000),
    idempotencyKey: z.string().trim().min(8).max(120),
  })
  .strict();

export type ModuleWrite = z.infer<typeof moduleWriteSchema>;
export type ModulePublish = z.infer<typeof modulePublishSchema>;
export type UsageCommandInput = z.infer<typeof usageCommandSchema>;
