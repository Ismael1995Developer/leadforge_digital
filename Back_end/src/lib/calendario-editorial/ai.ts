/**
 * Geração de legenda de post por IA (Anthropic/Claude) — Automação Fase 1.
 * Reaproveita o mesmo padrão do Gerador de Bio IA (lib/bio-ai/client.ts):
 * sem ANTHROPIC_API_KEY, `aiConfigured()` retorna false e a rota responde 503
 * em vez de quebrar. O texto gerado é editável no formulário (a IA é ponto de
 * partida, não substitui a escolha manual). Nunca importar no navegador.
 */

import Anthropic from "@anthropic-ai/sdk";
import {
  AI_SHORT_TIMEOUT_MS,
  createAnthropicClient,
} from "@backend/lib/shared/anthropic-client";
import { isAiGloballyEnabled } from "@backend/lib/ai/policy";
import { NETWORK_LABELS } from "./types";

const MODEL = "claude-haiku-4-5-20251001";

export interface PostAiInput {
  companyName: string;
  segment?: string | null;
  network: string;
  postType?: string | null;
  funnel?: string | null;
  /** O que o post precisa comunicar (briefing curto do usuário). */
  briefing: string;
}

export interface PostAiResult {
  caption: string;
  hashtags: string[];
}

const RETURN_POST_TOOL: Anthropic.Tool = {
  name: "return_post",
  description: "Retorna a legenda pronta do post e uma lista de hashtags.",
  input_schema: {
    type: "object",
    properties: {
      caption: {
        type: "string",
        description: "Legenda pronta para colar, com quebras de linha reais.",
      },
      hashtags: {
        type: "array",
        items: { type: "string" },
        minItems: 0,
        maxItems: 12,
      },
    },
    required: ["caption", "hashtags"],
  },
};

export function aiConfigured(): boolean {
  return isAiGloballyEnabled() && Boolean(process.env.ANTHROPIC_API_KEY);
}

const FUNNEL_HINT: Record<string, string> = {
  TOFU: "topo de funil (atrair/descobrir — conteúdo amplo, pouco comercial)",
  MOFU: "meio de funil (considerar — educar e gerar interesse)",
  BOFU: "fundo de funil (decidir/comprar — foco em conversão e oferta)",
};

function buildPrompt(input: PostAiInput): string {
  const networkLabel = NETWORK_LABELS[input.network] ?? input.network;
  const lines = [
    `Escreva a legenda de um post de ${networkLabel} para a empresa "${input.companyName}".`,
    input.segment ? `Segmento do negócio: ${input.segment}.` : null,
    input.postType ? `Formato da peça: ${input.postType}.` : null,
    input.funnel
      ? `Etapa do funil: ${FUNNEL_HINT[input.funnel] ?? input.funnel}.`
      : null,
    ``,
    `Briefing do que o post precisa comunicar:`,
    input.briefing,
    ``,
    `Escreva em português do Brasil, com tom adequado à rede e ao segmento.`,
    `Use emojis com moderação. Não invente dados de contato, preços ou`,
    `promessas que não estejam no briefing. Se fizer sentido, termine com uma`,
    `chamada para ação simples. Sugira também hashtags relevantes (sem exagero).`,
    ``,
    `Use a ferramenta return_post para responder — não escreva texto fora dela.`,
  ];
  return lines.filter((l) => l !== null).join("\n");
}

export async function generatePostText(
  input: PostAiInput,
): Promise<PostAiResult> {
  const client = createAnthropicClient(AI_SHORT_TIMEOUT_MS);

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 1200,
    tools: [RETURN_POST_TOOL],
    tool_choice: { type: "tool", name: "return_post" },
    messages: [{ role: "user", content: buildPrompt(input) }],
  });

  const toolUse = message.content.find(
    (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
  );
  if (!toolUse) {
    throw new Error("A IA não retornou o resultado esperado.");
  }

  const parsed = toolUse.input as { caption?: string; hashtags?: string[] };
  if (!parsed.caption || !parsed.caption.trim()) {
    throw new Error("A IA retornou um resultado incompleto.");
  }

  return {
    caption: parsed.caption.trim(),
    hashtags: Array.isArray(parsed.hashtags) ? parsed.hashtags : [],
  };
}
