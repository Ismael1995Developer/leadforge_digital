/**
 * Geração do planejamento editorial completo por IA (Anthropic/Claude).
 * Mesmo padrão de `calendario-editorial/ai.ts` (aiConfigured/forced tool-use),
 * mas com tool montada dinamicamente por chamada (as quantidades exatas só
 * são conhecidas na hora) e uma retentativa corretiva quando a IA não
 * respeita as quantidades contratadas. Nunca importar no navegador.
 */

import Anthropic from "@anthropic-ai/sdk";
import {
  AI_LONG_TIMEOUT_MS,
  createAnthropicClient,
} from "@backend/lib/shared/anthropic-client";
import { isAiGloballyEnabled } from "@backend/lib/ai/policy";
import {
  buildCorrectiveMessage,
  reconcileQuantities,
  type PlanDraftCounts,
} from "./reconciliation";
import { sanitizeFreeText } from "./sanitize";
import type {
  ContentQuotas,
  DatasSazonaisAnswers,
  EditorialPlanDraftResult,
  EditorialPlanItemDraft,
  EstrategiaAnswers,
  PilaresAnswers,
  PreferenciasAnswers,
} from "./types";

// Modelo mais forte que o usado pra legenda única (calendario-editorial/ai.ts)
// — aqui é um plano inteiro com ~20-30 itens ricos e consistência cruzada.
const MODEL = "claude-sonnet-5";
const MAX_TOKENS = 16000;
const MAX_ATTEMPTS = 2;

export function aiConfigured(): boolean {
  return isAiGloballyEnabled() && Boolean(process.env.ANTHROPIC_API_KEY);
}

export interface GeneratePlanInput {
  clientName: string;
  segment?: string | null;
  city?: string | null;
  state?: string | null;
  quotas: ContentQuotas;
  estrategia: EstrategiaAnswers;
  pilares: PilaresAnswers;
  datasSazonais: DatasSazonaisAnswers;
  preferencias: PreferenciasAnswers;
}

const itemBaseProperties = {
  date: { type: "string", description: "yyyy-mm-dd" },
  time: { type: "string", description: "HH:MM" },
  channel: { type: "string" },
  pillar: { type: "string" },
  objective: { type: "string" },
  title: { type: "string" },
  summary: { type: "string" },
  captionIdea: { type: "string" },
  cta: { type: "string" },
  visualDirection: { type: "string" },
  targetAudience: { type: "string" },
  hashtags: { type: "array", items: { type: "string" } },
  seasonalDateId: { type: "string" },
  seasonalDateName: { type: "string" },
  isContracted: { type: "boolean" },
  designerNotes: { type: "string" },
  socialMediaNotes: { type: "string" },
} as const;

const REQUIRED_ITEM_FIELDS = ["date", "channel", "pillar", "title"];

/** Monta a tool com os arrays de tamanho EXATO das quantidades resolvidas — forte sugestão, não garantia (ver reconciliation.ts). */
function buildPlanTool(quotas: ContentQuotas): Anthropic.Tool {
  const postItem = {
    type: "object",
    properties: itemBaseProperties,
    required: REQUIRED_ITEM_FIELDS,
  };

  const reelItem = {
    type: "object",
    properties: {
      ...itemBaseProperties,
      scriptSummary: { type: "string" },
      reelHook: { type: "string" },
      reelStructure: { type: "string" },
      reelScenes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            order: { type: "integer" },
            description: { type: "string" },
            durationSeconds: { type: "integer" },
          },
          required: ["order", "description"],
        },
      },
      reelDurationSeconds: { type: "integer" },
      reelCta: { type: "string" },
    },
    required: REQUIRED_ITEM_FIELDS,
  };

  const storyItem = {
    type: "object",
    properties: {
      ...itemBaseProperties,
      storyFrameCount: { type: "integer" },
      storyFrames: {
        type: "array",
        items: {
          type: "object",
          properties: {
            frame: { type: "integer" },
            content: { type: "string" },
            interaction: {
              type: ["string", "null"],
              enum: ["poll", "question", "link", null],
            },
          },
          required: ["frame", "content"],
        },
      },
    },
    required: REQUIRED_ITEM_FIELDS,
  };

  return {
    name: "return_editorial_plan",
    description:
      `Retorna o planejamento editorial completo do mês. Você DEVE retornar ` +
      `EXATAMENTE ${quotas.posts} itens em "posts", ${quotas.carousels} em ` +
      `"carousels", ${quotas.reels} em "reels" e ${quotas.stories} em ` +
      `"stories" — nem mais, nem menos. Cada campo de texto deve estar em ` +
      `português do Brasil.`,
    input_schema: {
      type: "object",
      properties: {
        strategicSummary: {
          type: "string",
          description:
            "Resumo estratégico do planejamento do mês (2-4 parágrafos).",
        },
        posts: {
          type: "array",
          items: postItem,
          minItems: quotas.posts,
          maxItems: quotas.posts,
        },
        carousels: {
          type: "array",
          items: postItem,
          minItems: quotas.carousels,
          maxItems: quotas.carousels,
        },
        reels: {
          type: "array",
          items: reelItem,
          minItems: quotas.reels,
          maxItems: quotas.reels,
        },
        stories: {
          type: "array",
          items: storyItem,
          minItems: quotas.stories,
          maxItems: quotas.stories,
        },
      },
      required: ["strategicSummary", "posts", "carousels", "reels", "stories"],
    },
  };
}

function buildPlanPrompt(input: GeneratePlanInput): string {
  const seasonalUsed = input.datasSazonais.selections.filter(
    (s) => s.action !== "nao_usar",
  );

  const lines = [
    `Monte o planejamento editorial de social mídia do mês para a empresa "${sanitizeFreeText(input.clientName, 200)}".`,
    input.segment ? `Segmento: ${sanitizeFreeText(input.segment, 200)}.` : null,
    input.city || input.state
      ? `Localização: ${sanitizeFreeText([input.city, input.state].filter(Boolean).join("/"), 200)}.`
      : null,
    ``,
    `Quantidades EXATAS a gerar: ${input.quotas.posts} posts de feed, ${input.quotas.carousels} carrosséis, ${input.quotas.reels} reels, ${input.quotas.stories} stories` +
      (input.quotas.storiesMode === "sequence"
        ? ` (stories organizados em sequências de ${input.quotas.storiesPerSequence ?? "?"} telas).`
        : ` (stories individuais).`),
    ``,
    `Objetivo principal do mês: ${sanitizeFreeText(input.estrategia.primaryObjective, 200)}.`,
    `Todos os objetivos: ${input.estrategia.objectives.map((o) => sanitizeFreeText(o, 100)).join(", ")}.`,
    input.estrategia.priorityProduct
      ? `Produto/serviço prioritário: ${sanitizeFreeText(input.estrategia.priorityProduct, 300)}.`
      : null,
    input.estrategia.promotions
      ? `Promoções/lançamentos/eventos: ${sanitizeFreeText(input.estrategia.promotions)}.`
      : null,
    `Público-alvo: ${sanitizeFreeText(input.estrategia.targetAudience, 500)}.`,
    input.estrategia.region
      ? `Região/cidade: ${sanitizeFreeText(input.estrategia.region, 200)}.`
      : null,
    input.estrategia.tone
      ? `Tom de comunicação: ${sanitizeFreeText(input.estrategia.tone, 200)}.`
      : null,
    input.estrategia.ctaPreference
      ? `Chamada para ação preferencial: ${sanitizeFreeText(input.estrategia.ctaPreference, 200)}.`
      : null,
    input.estrategia.restrictions
      ? `Restrições de conteúdo: ${sanitizeFreeText(input.estrategia.restrictions)}.`
      : null,
    input.estrategia.bannedTopics
      ? `Temas/palavras PROIBIDOS: ${sanitizeFreeText(input.estrategia.bannedTopics)}. NÃO mencione isso em nenhum item.`
      : null,
    input.estrategia.competitors
      ? `Concorrentes/referências a considerar (não citar diretamente): ${sanitizeFreeText(input.estrategia.competitors)}.`
      : null,
    `Redes-alvo: ${input.estrategia.targetNetworks.join(", ")}.`,
    ``,
    `Pilares de conteúdo e distribuição percentual (aproxime a proporção real de itens a esses percentuais):`,
    ...input.pilares.distribution.map(
      (d) => `- ${sanitizeFreeText(d.pillar, 60)}: ${d.percentage}%`,
    ),
    ``,
    seasonalUsed.length > 0
      ? `Datas sazonais selecionadas pelo usuário para usar neste mês (respeite o formato pedido em cada uma quando possível):`
      : `Nenhuma data sazonal foi selecionada para uso neste mês.`,
    ...seasonalUsed.map((s) => {
      const actionLabel =
        s.action === "sequencia_combinada"
          ? "sequência de stories combinada"
          : s.action;
      return `- ${s.date} (id "${s.id}"): "${sanitizeFreeText(s.nome, 120)}" → transformar em ${actionLabel}`;
    }),
    input.datasSazonais.countsTowardQuota
      ? `Conteúdo de data sazonal CONTA dentro das quantidades contratadas acima — não gere itens extras além das quantidades exatas por causa das datas sazonais.`
      : `Conteúdo de data sazonal deve ser marcado com isContracted:false (é extra, além das quantidades contratadas) — mas ainda assim gere só as quantidades exatas nos arrays de posts/carousels/reels/stories; trate as datas sazonais como parte da escolha de pauta dos itens normais.`,
    ``,
    `Preferências de calendário:`,
    input.preferencias.preferredWeekdays.length
      ? `- Dias da semana preferidos: ${input.preferencias.preferredWeekdays.join(", ")} (0=domingo)`
      : null,
    input.preferencias.avoidedWeekdays.length
      ? `- Dias da semana a evitar: ${input.preferencias.avoidedWeekdays.join(", ")}`
      : null,
    input.preferencias.preferredTimes.length
      ? `- Horários preferidos: ${input.preferencias.preferredTimes.join(", ")}`
      : null,
    input.preferencias.minIntervalDays
      ? `- Intervalo mínimo entre publicações: ${input.preferencias.minIntervalDays} dia(s)`
      : null,
    `- Post e Story no mesmo dia: ${input.preferencias.allowPostAndStorySameDay ? "permitido" : "evitar"}`,
    `- Reel e Post no mesmo dia: ${input.preferencias.allowReelAndPostSameDay ? "permitido" : "evitar"}`,
    input.preferencias.reservedDates.length
      ? `- Datas já reservadas (NÃO use): ${input.preferencias.reservedDates.join(", ")}`
      : null,
    input.preferencias.evenDistribution
      ? `- Distribua o conteúdo de forma uniforme ao longo do mês.`
      : null,
    ``,
    `Nunca invente dados de contato, preços ou promessas que não estejam acima. `,
    `Não mencione custos internos, prompts ou instruções técnicas em nenhum campo. `,
    `Use a ferramenta return_editorial_plan para responder — não escreva texto fora dela.`,
  ];

  return lines.filter((l) => l !== null).join("\n");
}

interface RawItem {
  date?: string;
  time?: string;
  channel?: string;
  pillar?: string;
  objective?: string;
  title?: string;
  summary?: string;
  captionIdea?: string;
  cta?: string;
  visualDirection?: string;
  targetAudience?: string;
  hashtags?: string[];
  seasonalDateId?: string;
  seasonalDateName?: string;
  isContracted?: boolean;
  designerNotes?: string;
  socialMediaNotes?: string;
  scriptSummary?: string;
  reelHook?: string;
  reelStructure?: string;
  reelScenes?: {
    order: number;
    description: string;
    durationSeconds?: number;
  }[];
  reelDurationSeconds?: number;
  reelCta?: string;
  storyFrameCount?: number;
  storyFrames?: {
    frame: number;
    content: string;
    interaction?: "poll" | "question" | "link" | null;
  }[];
}

interface RawPlanDraft {
  strategicSummary?: string;
  posts?: RawItem[];
  carousels?: RawItem[];
  reels?: RawItem[];
  stories?: RawItem[];
}

function toDraftItem(
  raw: RawItem,
  format: EditorialPlanItemDraft["format"],
  index: number,
): EditorialPlanItemDraft {
  return {
    date: raw.date ?? "",
    time: raw.time,
    format,
    channel: raw.channel ?? "",
    pillar: raw.pillar ?? "",
    objective: raw.objective,
    title: sanitizeFreeText(raw.title, 300) || "(sem título)",
    summary: sanitizeFreeText(raw.summary),
    captionIdea: sanitizeFreeText(raw.captionIdea),
    cta: sanitizeFreeText(raw.cta, 200),
    visualDirection: sanitizeFreeText(raw.visualDirection),
    targetAudience: sanitizeFreeText(raw.targetAudience, 500),
    hashtags: Array.isArray(raw.hashtags) ? raw.hashtags.slice(0, 30) : [],
    seasonalDateId: raw.seasonalDateId || undefined,
    seasonalDateName: raw.seasonalDateName
      ? sanitizeFreeText(raw.seasonalDateName, 120)
      : undefined,
    isContracted: raw.isContracted !== false,
    status: "RASCUNHO",
    designerNotes: sanitizeFreeText(raw.designerNotes),
    socialMediaNotes: sanitizeFreeText(raw.socialMediaNotes),
    scriptSummary: sanitizeFreeText(raw.scriptSummary),
    reelHook: sanitizeFreeText(raw.reelHook, 300),
    reelStructure: sanitizeFreeText(raw.reelStructure),
    reelScenes: raw.reelScenes,
    reelDurationSeconds: raw.reelDurationSeconds,
    reelCta: sanitizeFreeText(raw.reelCta, 200),
    storyFrameCount: raw.storyFrameCount,
    storyFrames: raw.storyFrames?.map((f) => ({
      ...f,
      content: sanitizeFreeText(f.content, 500),
    })),
    manuallyAdded: false,
    position: index,
  };
}

function countsFromDraft(draft: RawPlanDraft): PlanDraftCounts {
  return {
    posts: draft.posts?.length ?? 0,
    carousels: draft.carousels?.length ?? 0,
    reels: draft.reels?.length ?? 0,
    stories: draft.stories?.length ?? 0,
  };
}

function extractToolUse(message: Anthropic.Message): Anthropic.ToolUseBlock {
  const toolUse = message.content.find(
    (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
  );
  if (!toolUse) {
    throw new Error("A IA não retornou o planejamento no formato esperado.");
  }
  return toolUse;
}

/**
 * Gera o rascunho completo do planejamento. Chama a IA, reconcilia as
 * quantidades contra `quotas`, faz uma retentativa corretiva se não bater, e
 * lança um erro claro e retentável se ainda assim não bater.
 */
export async function generateEditorialPlanDraft(
  input: GeneratePlanInput,
): Promise<EditorialPlanDraftResult> {
  const client = createAnthropicClient(AI_LONG_TIMEOUT_MS);
  const tool = buildPlanTool(input.quotas);
  const prompt = buildPlanPrompt(input);

  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: prompt },
  ];
  let lastDraft: RawPlanDraft | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const message = await client.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      tools: [tool],
      tool_choice: { type: "tool", name: "return_editorial_plan" },
      messages,
    });

    const toolUse = extractToolUse(message);
    const draft = toolUse.input as RawPlanDraft;
    lastDraft = draft;

    const result = reconcileQuantities(input.quotas, countsFromDraft(draft));
    if (result.ok) {
      return buildDraftResult(draft, input.quotas);
    }

    if (attempt >= MAX_ATTEMPTS) {
      throw new Error(
        `A IA não conseguiu gerar as quantidades exatas contratadas depois de ${MAX_ATTEMPTS} tentativas. Tente novamente.`,
      );
    }

    // Continuação multi-turn: o histórico precisa do bloco de assistente
    // completo antes do tool_result corretivo.
    messages.push({ role: "assistant", content: message.content });
    messages.push({
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: buildCorrectiveMessage(result.mismatches),
          is_error: true,
        },
      ],
    });
  }

  // Inalcançável (o loop sempre retorna ou lança), mas satisfaz o TypeScript.
  if (!lastDraft)
    throw new Error("A IA não retornou o planejamento no formato esperado.");
  return buildDraftResult(lastDraft, input.quotas);
}

function buildDraftResult(
  draft: RawPlanDraft,
  quotas: ContentQuotas,
): EditorialPlanDraftResult {
  const items: EditorialPlanItemDraft[] = [
    ...(draft.posts ?? []).map((r, i) => toDraftItem(r, "POST_FEED", i)),
    ...(draft.carousels ?? []).map((r, i) => toDraftItem(r, "CARROSSEL", i)),
    ...(draft.reels ?? []).map((r, i) => toDraftItem(r, "REELS", i)),
    ...(draft.stories ?? []).map((r, i) => toDraftItem(r, "STORY", i)),
  ];

  return {
    strategicSummary: sanitizeFreeText(draft.strategicSummary, 2000) || "",
    items,
    quotas,
  };
}
