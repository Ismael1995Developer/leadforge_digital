/**
 * Roteador de modelos de IA (Feature-027.4) — OpenRouter.
 *
 * Uma chave só (`OPENROUTER_API_KEY`, no ambiente) dá acesso a centenas de
 * modelos; a API do roteador informa o preço de cada um em US$ por token. O
 * Master busca, ativa e define câmbio e margem; o preço em reais por milhão de
 * tokens é calculado aqui e CONGELADO no catálogo até a próxima atualização
 * ("Atualizar preços"). O cliente nunca paga um preço que ninguém viu.
 *
 * O preço que vale é sempre o recalculado no servidor — a tela não manda preço
 * de modelo do roteador.
 */
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { toAiModelView, type AiModelView } from "./catalog";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const TIMEOUT_MS = 15_000;

export class AiRouterError extends Error {
  constructor(
    readonly code:
      | "ROUTER_KEY_MISSING"
      | "ROUTER_UNREACHABLE"
      | "MODEL_NOT_FOUND"
      | "PRICING_NOT_SET"
      | "PRICE_INVALID",
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AiRouterError";
  }
}

export function routerApiKey(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  return env.OPENROUTER_API_KEY?.trim() || null;
}

/**
 * US$ por token (string da API, ex. "0.000003") → micro-dólar por milhão de
 * tokens (inteiro). Preço negativo ("-1" = variável) ou inválido → null.
 */
export function usdPerTokenToMicroPerMTok(raw: unknown): number | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return null;
  const micro = Math.round(value * 1e12);
  return Number.isSafeInteger(micro) && micro <= 2_000_000_000 ? micro : null;
}

export interface AiPricingSettings {
  /** Centavos de real por dólar (ex.: 550 = R$ 5,50). */
  fxCentsPerUsd: number;
  /** Margem em pontos percentuais (ex.: 30 = +30%). */
  marginPct: number;
}

/**
 * Centavos de real por milhão de tokens = micro-US$ × câmbio × (1 + margem),
 * arredondado para cima (nunca subcobra).
 */
export function routerPriceCents(
  microUsdPerMTok: number,
  settings: AiPricingSettings,
): number {
  return Math.ceil(
    (microUsdPerMTok * settings.fxCentsPerUsd * (100 + settings.marginPct)) /
      100_000_000,
  );
}

export const aiPricingSettingsSchema = z
  .object({
    fxCentsPerUsd: z.number().int().min(1).max(10_000),
    marginPct: z.number().int().min(0).max(500),
  })
  .strict();

export async function getAiPricingSettings(): Promise<AiPricingSettings | null> {
  const row = await prisma.saasAiSettings.findUnique({
    where: { id: "default" },
  });
  return row
    ? { fxCentsPerUsd: row.fxCentsPerUsd, marginPct: row.marginPct }
    : null;
}

export async function saveAiPricingSettings(
  raw: unknown,
  actorUserId: string,
): Promise<AiPricingSettings> {
  const input = aiPricingSettingsSchema.parse(raw);
  await prisma.saasAiSettings.upsert({
    where: { id: "default" },
    update: { ...input, updatedById: actorUserId },
    create: { id: "default", ...input, updatedById: actorUserId },
  });
  return input;
}

export interface RouterModel {
  modelId: string;
  name: string;
  contextLength: number | null;
  inputMicroUsdPerMTok: number;
  outputMicroUsdPerMTok: number;
}

const MODEL_ID = /^[A-Za-z0-9._:/-]{2,100}$/;

/** Converte a resposta de `GET /models`; descarta o que não tem preço fixo. */
export function parseRouterModels(body: unknown): RouterModel[] {
  const data = (body as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const out: RouterModel[] = [];
  for (const item of data as Record<string, unknown>[]) {
    const id = typeof item?.id === "string" ? item.id : "";
    if (!MODEL_ID.test(id)) continue;
    const pricing = (item.pricing ?? {}) as Record<string, unknown>;
    const input = usdPerTokenToMicroPerMTok(pricing.prompt);
    const output = usdPerTokenToMicroPerMTok(pricing.completion);
    if (input === null || output === null) continue;
    out.push({
      modelId: id,
      name:
        typeof item.name === "string" && item.name.trim()
          ? item.name.trim().slice(0, 100)
          : id,
      contextLength:
        typeof item.context_length === "number" ? item.context_length : null,
      inputMicroUsdPerMTok: input,
      outputMicroUsdPerMTok: output,
    });
  }
  return out;
}

export async function fetchRouterModels(
  deps: {
    fetchImpl?: typeof fetch;
    env?: Readonly<Record<string, string | undefined>>;
  } = {},
): Promise<RouterModel[]> {
  const key = routerApiKey(deps.env);
  if (!key) {
    throw new AiRouterError(
      "ROUTER_KEY_MISSING",
      "Defina OPENROUTER_API_KEY no servidor.",
      503,
    );
  }
  try {
    const res = await (deps.fetchImpl ?? fetch)(
      `${OPENROUTER_BASE_URL}/models`,
      {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!res.ok) throw new Error(`status ${res.status}`);
    return parseRouterModels(await res.json());
  } catch {
    throw new AiRouterError(
      "ROUTER_UNREACHABLE",
      "Não foi possível consultar o roteador de modelos.",
      502,
    );
  }
}

export interface RouterSearchResult extends RouterModel {
  /** Preço em centavos por milhão com o câmbio e a margem atuais. */
  inputCentsPerMTok: number | null;
  outputCentsPerMTok: number | null;
  inCatalog: boolean;
}

/** Busca no roteador por id ou nome (até 50), com o preço em reais calculado. */
export async function searchRouterModels(
  query: string,
  deps: Parameters<typeof fetchRouterModels>[0] = {},
): Promise<RouterSearchResult[]> {
  const q = query.trim().toLowerCase().slice(0, 60);
  const [models, settings, catalog] = await Promise.all([
    fetchRouterModels(deps),
    getAiPricingSettings(),
    prisma.saasAiModel.findMany({
      where: { provider: "openrouter" },
      select: { modelId: true },
    }),
  ]);
  const have = new Set(catalog.map((m) => m.modelId));
  return models
    .filter(
      (m) =>
        !q ||
        m.modelId.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q),
    )
    .slice(0, 50)
    .map((m) => ({
      ...m,
      inputCentsPerMTok: settings
        ? routerPriceCents(m.inputMicroUsdPerMTok, settings)
        : null,
      outputCentsPerMTok: settings
        ? routerPriceCents(m.outputMicroUsdPerMTok, settings)
        : null,
      inCatalog: have.has(m.modelId),
    }));
}

export const addRouterModelSchema = z
  .object({
    modelId: z.string().trim().regex(MODEL_ID),
    label: z.string().trim().min(2).max(60),
    packages: z
      .array(z.enum(["free", "plus", "premium"]))
      .max(3)
      .refine((v) => new Set(v).size === v.length, "plano repetido"),
    active: z.boolean(),
  })
  .strict();

/**
 * Coloca (ou atualiza) um modelo do roteador no catálogo. O preço vem do
 * roteador e da configuração — nunca do corpo da requisição.
 */
export async function addRouterModel(
  raw: unknown,
  actorUserId: string,
  deps: Parameters<typeof fetchRouterModels>[0] & { now?: Date } = {},
): Promise<AiModelView> {
  const input = addRouterModelSchema.parse(raw);
  const settings = await getAiPricingSettings();
  if (!settings) {
    throw new AiRouterError(
      "PRICING_NOT_SET",
      "Defina câmbio e margem antes de adicionar modelos do roteador.",
      409,
    );
  }
  const found = (await fetchRouterModels(deps)).find(
    (m) => m.modelId === input.modelId,
  );
  if (!found) {
    throw new AiRouterError(
      "MODEL_NOT_FOUND",
      "Modelo não encontrado no roteador.",
      404,
    );
  }
  const priced = {
    inputCentsPerMTok: routerPriceCents(found.inputMicroUsdPerMTok, settings),
    outputCentsPerMTok: routerPriceCents(found.outputMicroUsdPerMTok, settings),
    sourceInputMicroUsdPerMTok: found.inputMicroUsdPerMTok,
    sourceOutputMicroUsdPerMTok: found.outputMicroUsdPerMTok,
    sourcePricedAt: deps.now ?? new Date(),
  };
  if (
    priced.inputCentsPerMTok > 10_000_000 ||
    priced.outputCentsPerMTok > 10_000_000
  ) {
    throw new AiRouterError("PRICE_INVALID", "Preço fora do limite.", 409);
  }
  const row = await prisma.saasAiModel.upsert({
    where: {
      provider_modelId: { provider: "openrouter", modelId: input.modelId },
    },
    update: {
      label: input.label,
      packages: input.packages,
      active: input.active,
      ...priced,
      updatedById: actorUserId,
    },
    create: {
      provider: "openrouter",
      modelId: input.modelId,
      label: input.label,
      packages: input.packages,
      active: input.active,
      ...priced,
      updatedById: actorUserId,
    },
  });
  return toAiModelView(row);
}

export interface RouterSyncResult {
  updated: number;
  /** Modelos do catálogo que sumiram do roteador: desativados. */
  deactivated: string[];
}

/**
 * "Atualizar preços": relê o roteador e recalcula o preço de cada modelo
 * `openrouter` do catálogo com o câmbio e a margem atuais. Modelo que saiu do
 * roteador (ou ficou sem preço fixo) é desativado — não se cobra por preço
 * desconhecido.
 */
export async function syncRouterPrices(
  actorUserId: string,
  deps: Parameters<typeof fetchRouterModels>[0] & { now?: Date } = {},
): Promise<RouterSyncResult> {
  const settings = await getAiPricingSettings();
  if (!settings) {
    throw new AiRouterError(
      "PRICING_NOT_SET",
      "Defina câmbio e margem antes de atualizar os preços.",
      409,
    );
  }
  const router = new Map(
    (await fetchRouterModels(deps)).map((m) => [m.modelId, m]),
  );
  const catalog = await prisma.saasAiModel.findMany({
    where: { provider: "openrouter" },
  });
  const now = deps.now ?? new Date();
  let updated = 0;
  const deactivated: string[] = [];
  for (const model of catalog) {
    const source = router.get(model.modelId);
    if (!source) {
      if (model.active) {
        await prisma.saasAiModel.update({
          where: { id: model.id },
          data: { active: false, updatedById: actorUserId },
        });
        deactivated.push(model.modelId);
      }
      continue;
    }
    await prisma.saasAiModel.update({
      where: { id: model.id },
      data: {
        inputCentsPerMTok: routerPriceCents(
          source.inputMicroUsdPerMTok,
          settings,
        ),
        outputCentsPerMTok: routerPriceCents(
          source.outputMicroUsdPerMTok,
          settings,
        ),
        sourceInputMicroUsdPerMTok: source.inputMicroUsdPerMTok,
        sourceOutputMicroUsdPerMTok: source.outputMicroUsdPerMTok,
        sourcePricedAt: now,
        updatedById: actorUserId,
      },
    });
    updated += 1;
  }
  return { updated, deactivated };
}
