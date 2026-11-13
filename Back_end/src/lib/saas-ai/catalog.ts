/**
 * Catálogo de modelos de IA oferecidos aos SaaS (Feature-027.1).
 *
 * - A CHAVE do provedor mora no ambiente do servidor (regra do projeto:
 *   segredo em variável de ambiente). Aqui só se diz se ela existe.
 * - Preço: o que a LeadForge cobra, em centavos por milhão de tokens.
 * - Só o Master edita (rota com `requireMasterAdmin`). Nenhum modelo é usado
 *   ainda: o gateway (027.4) depende das decisões do dono.
 */
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";

/**
 * `openrouter` é o roteador de modelos (027.4): uma chave só e o preço de cada
 * modelo lido da API dele. É o único provedor que o gateway chama hoje; os
 * diretos ficam no catálogo para quem já os cadastrou.
 */
export const AI_PROVIDERS = [
  "openrouter",
  "anthropic",
  "openai",
  "google",
] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** Variável de ambiente que guarda a chave de cada provedor. */
export const PROVIDER_KEY_ENV: Record<AiProvider, string> = {
  openrouter: "OPENROUTER_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GEMINI_API_KEY",
};

export function providerKeyConfigured(
  provider: AiProvider,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return Boolean(env[PROVIDER_KEY_ENV[provider]]?.trim());
}

const MAX_CENTS_PER_MTOK = 10_000_000; // R$ 100 mil por milhão: teto contra erro de unidade

export const aiModelInputSchema = z
  .object({
    provider: z.enum(AI_PROVIDERS),
    modelId: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[A-Za-z0-9._:-]+$/),
    label: z.string().trim().min(2).max(60),
    inputCentsPerMTok: z.number().int().min(0).max(MAX_CENTS_PER_MTOK),
    outputCentsPerMTok: z.number().int().min(0).max(MAX_CENTS_PER_MTOK),
    packages: z
      .array(z.enum(["free", "plus", "premium"]))
      .max(3)
      .refine((v) => new Set(v).size === v.length, "plano repetido"),
    active: z.boolean(),
  })
  .strict();

export type AiModelInput = z.infer<typeof aiModelInputSchema>;

export interface AiModelView extends AiModelInput {
  id: string;
  providerKeyConfigured: boolean;
  /** Preço de origem no roteador (US$ por milhão de tokens); null se manual. */
  sourceUsdPerMTok: { input: number; output: number } | null;
  sourcePricedAt: string | null;
  updatedAt: string;
}

function view(row: {
  id: string;
  provider: string;
  modelId: string;
  label: string;
  inputCentsPerMTok: number;
  outputCentsPerMTok: number;
  packages: string[];
  active: boolean;
  sourceInputMicroUsdPerMTok?: number | null;
  sourceOutputMicroUsdPerMTok?: number | null;
  sourcePricedAt?: Date | null;
  updatedAt: Date;
}): AiModelView {
  const provider = (AI_PROVIDERS as readonly string[]).includes(row.provider)
    ? (row.provider as AiProvider)
    : "openrouter";
  return {
    id: row.id,
    provider,
    modelId: row.modelId,
    label: row.label,
    inputCentsPerMTok: row.inputCentsPerMTok,
    outputCentsPerMTok: row.outputCentsPerMTok,
    packages: row.packages.filter((p): p is "free" | "plus" | "premium" =>
      ["free", "plus", "premium"].includes(p),
    ),
    active: row.active,
    providerKeyConfigured: providerKeyConfigured(provider),
    sourceUsdPerMTok:
      row.sourceInputMicroUsdPerMTok != null &&
      row.sourceOutputMicroUsdPerMTok != null
        ? {
            input: row.sourceInputMicroUsdPerMTok / 1_000_000,
            output: row.sourceOutputMicroUsdPerMTok / 1_000_000,
          }
        : null,
    sourcePricedAt: row.sourcePricedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listAiModels(): Promise<AiModelView[]> {
  const rows = await prisma.saasAiModel.findMany({
    orderBy: [{ provider: "asc" }, { label: "asc" }],
  });
  return rows.map(view);
}

/** Cria ou atualiza pelo par provedor + modelo (idempotente). */
export async function saveAiModel(
  raw: unknown,
  actorUserId: string,
): Promise<AiModelView> {
  const input = aiModelInputSchema.parse(raw);
  const row = await prisma.saasAiModel.upsert({
    where: {
      provider_modelId: { provider: input.provider, modelId: input.modelId },
    },
    update: {
      label: input.label,
      inputCentsPerMTok: input.inputCentsPerMTok,
      outputCentsPerMTok: input.outputCentsPerMTok,
      packages: input.packages,
      active: input.active,
      updatedById: actorUserId,
    },
    create: { ...input, updatedById: actorUserId },
  });
  return view(row);
}

/**
 * Custo em centavos de uma chamada, arredondado para cima (nunca subcobra
 * por fração de centavo). Puro: o gateway (027.4) usa para reservar e debitar.
 */
export function costCents(
  model: Pick<AiModelInput, "inputCentsPerMTok" | "outputCentsPerMTok">,
  tokens: { input: number; output: number },
): number {
  if (
    !Number.isSafeInteger(tokens.input) ||
    !Number.isSafeInteger(tokens.output) ||
    tokens.input < 0 ||
    tokens.output < 0
  ) {
    throw new Error("contagem de tokens inválida");
  }
  const micro =
    tokens.input * model.inputCentsPerMTok +
    tokens.output * model.outputCentsPerMTok;
  return Math.ceil(micro / 1_000_000);
}

/** Mesma projeção para quem grava o catálogo por outro caminho (roteador). */
export const toAiModelView = view;
