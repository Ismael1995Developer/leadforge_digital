import { z } from "zod";

// Limites de tamanho — mesma lógica de `sanitize.ts`: texto livre do usuário
// nunca vai sem limite pro prompt da IA nem pro PDF.
const shortText = (max = 200) => z.string().trim().max(max);
const longText = (max = 4000) => z.string().trim().max(max);

export const contentQuotasSchema = z.object({
  posts: z.number().int().min(0),
  carousels: z.number().int().min(0),
  reels: z.number().int().min(0),
  stories: z.number().int().min(0),
  storiesMode: z.enum(["individual", "sequence"]),
  storiesPerSequence: z.number().int().min(1).max(20).optional(),
  postsPerWeek: z.number().int().min(0).max(30).optional(),
  source: z.enum(["contract", "manual"]),
  /** true quando o usuário ajustou o que veio do contrato (ou preencheu do zero). */
  manuallyAdjusted: z.boolean().optional(),
});

/** Parse defensivo do Json de `ContractedService.contentQuotas` — nada valida a forma dele na escrita ainda. */
export const contractContentQuotasSchema = contentQuotasSchema
  .omit({ source: true })
  .partial();

export const periodoContratoSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  contractId: z.string().optional(),
  proposalId: z.string().optional(),
  contractedServiceId: z.string().optional(),
  channels: z.array(shortText(40)).min(1, "Selecione ao menos um canal."),
  quotas: contentQuotasSchema,
  notes: longText().optional(),
});

export const estrategiaSchema = z
  .object({
    objectives: z.array(shortText()).min(1, "Selecione ao menos um objetivo."),
    primaryObjective: shortText().min(1, "Defina o objetivo principal."),
    priorityProduct: shortText(300).optional(),
    promotions: longText().optional(),
    targetAudience: shortText(500).min(1, "Descreva o público-alvo."),
    region: shortText(200).optional(),
    tone: shortText(200).optional(),
    ctaPreference: shortText(200).optional(),
    restrictions: longText().optional(),
    bannedTopics: longText().optional(),
    competitors: longText().optional(),
    targetNetworks: z
      .array(shortText(40))
      .min(1, "Selecione ao menos uma rede."),
  })
  .refine((data) => data.objectives.includes(data.primaryObjective), {
    message:
      "O objetivo principal precisa estar entre os objetivos selecionados.",
    path: ["primaryObjective"],
  });

const PERCENTAGE_TOLERANCE = 0.01;

export const pilaresSchema = z.object({
  distribution: z
    .array(
      z.object({
        pillar: shortText(60).min(1, "Nome do pilar obrigatório."),
        percentage: z.number().min(0).max(100),
      }),
    )
    .min(1, "Selecione ao menos um pilar.")
    .refine(
      (dist) =>
        Math.abs(dist.reduce((sum, d) => sum + d.percentage, 0) - 100) <=
        PERCENTAGE_TOLERANCE,
      { message: "A soma dos percentuais precisa ser 100%." },
    ),
});

export const seasonalDateSelectionSchema = z.object({
  id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"),
  nome: shortText(120),
  action: z.enum(["nao_usar", "post", "reel", "story", "sequencia_combinada"]),
});

export const datasSazonaisSchema = z.object({
  selections: z.array(seasonalDateSelectionSchema),
  countsTowardQuota: z.boolean().default(true),
});

export const preferenciasSchema = z.object({
  preferredWeekdays: z.array(z.number().int().min(0).max(6)).default([]),
  avoidedWeekdays: z.array(z.number().int().min(0).max(6)).default([]),
  preferredTimes: z
    .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário inválido"))
    .default([]),
  minIntervalDays: z.number().int().min(0).max(31).optional(),
  allowPostAndStorySameDay: z.boolean().default(true),
  allowReelAndPostSameDay: z.boolean().default(true),
  reservedDates: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"))
    .default([]),
  clientApprovalLeadDays: z.number().int().min(0).max(30).optional(),
  artDeliveryLeadDays: z.number().int().min(0).max(30).optional(),
  evenDistribution: z.boolean().default(true),
});

/** Payload completo enviado a `POST .../planejamento/gerar`. */
export const wizardAnswersSchema = z.object({
  periodo: periodoContratoSchema,
  estrategia: estrategiaSchema,
  pilares: pilaresSchema,
  datasSazonais: datasSazonaisSchema,
  preferencias: preferenciasSchema,
});

const reelSceneSchema = z.object({
  order: z.number().int().min(0),
  description: shortText(500),
  durationSeconds: z.number().int().min(0).max(600).optional(),
});

const storyFrameSchema = z.object({
  frame: z.number().int().min(1),
  content: shortText(500),
  interaction: z.enum(["poll", "question", "link"]).nullable().optional(),
});

/** Item finalizado na pré-visualização (editado, adicionado manualmente ou vindo da IA). */
export const planItemInputSchema = z.object({
  id: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário inválido")
    .optional(),
  format: z.enum(["POST_FEED", "CARROSSEL", "REELS", "STORY"]),
  channel: shortText(40).min(1, "Canal obrigatório."),
  pillar: shortText(60).min(1, "Pilar obrigatório."),
  objective: shortText(200).optional(),
  title: shortText(300).min(1, "Título obrigatório."),
  summary: longText().optional(),
  captionIdea: longText().optional(),
  cta: shortText(200).optional(),
  visualDirection: longText().optional(),
  targetAudience: shortText(500).optional(),
  hashtags: z.array(shortText(60)).max(30).default([]),
  seasonalDateId: z.string().optional(),
  seasonalDateName: shortText(120).optional(),
  isContracted: z.boolean().default(true),
  status: z
    .enum([
      "PENDENTE_CONTEUDO",
      "RASCUNHO",
      "EM_PRODUCAO",
      "AGUARDANDO_APROVACAO",
      "APROVADO",
      "AGENDADO",
      "PUBLICADO",
    ])
    .default("RASCUNHO"),
  designerNotes: longText().optional(),
  socialMediaNotes: longText().optional(),
  scriptSummary: longText().optional(),
  reelHook: shortText(300).optional(),
  reelStructure: longText().optional(),
  reelScenes: z.array(reelSceneSchema).max(50).optional(),
  reelDurationSeconds: z.number().int().min(0).max(3600).optional(),
  reelCta: shortText(200).optional(),
  storyFrameCount: z.number().int().min(1).max(50).optional(),
  storyFrames: z.array(storyFrameSchema).max(50).optional(),
  manuallyAdded: z.boolean().default(false),
  position: z.number().int().min(0).default(0),
  assigneeId: z.string().optional(),
  assigneeName: shortText(120).optional(),
  relatedProduct: shortText(300).optional(),
  productionDeadline: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .optional(),
  approvalDeadline: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .optional(),
});

export const confirmPlanSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  /** AI = veio do wizard com IA; MANUAL_RULES = veio do motor determinístico. Nunca misturado. */
  generationMode: z.enum(["AI", "MANUAL_RULES"]),
  quotas: contentQuotasSchema,
  generationRun: z.record(z.string(), z.unknown()),
  strategicSummary: shortText(2000).optional(),
  contractedServiceId: z.string().optional(),
  mode: z.enum([
    "abrir_existente",
    "complementar",
    "nova_versao",
    "substituir",
  ]),
  /** Id do plano ATUAL visto pelo client ao abrir o wizard/diálogo — `null` se nenhum. Compare-and-swap contra corrida. */
  expectedCurrentPlanId: z.string().nullable(),
  items: z
    .array(planItemInputSchema)
    .min(1, "O planejamento precisa ter ao menos um item."),
});

export type ContentQuotasInput = z.infer<typeof contentQuotasSchema>;
export type PeriodoContratoInput = z.infer<typeof periodoContratoSchema>;
export type EstrategiaInput = z.infer<typeof estrategiaSchema>;
export type PilaresInput = z.infer<typeof pilaresSchema>;
export type DatasSazonaisInput = z.infer<typeof datasSazonaisSchema>;
export type PreferenciasInput = z.infer<typeof preferenciasSchema>;
export type WizardAnswersInput = z.infer<typeof wizardAnswersSchema>;
export type PlanItemInput = z.infer<typeof planItemInputSchema>;
export type ConfirmPlanInput = z.infer<typeof confirmPlanSchema>;
