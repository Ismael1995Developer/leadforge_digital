/**
 * Chamada ao modelo (Anthropic/Claude) que gera as 5 variantes de bio.
 * Sem ANTHROPIC_API_KEY, `configured()` retorna false — a rota que chama
 * este módulo responde 503 em vez de quebrar (mesmo padrão de
 * lib/pagamentos/config.ts).
 */

import Anthropic from "@anthropic-ai/sdk";
import {
  AI_SHORT_TIMEOUT_MS,
  createAnthropicClient,
} from "@backend/lib/shared/anthropic-client";
import { isAiGloballyEnabled } from "@backend/lib/ai/policy";
import type { BioAiInput, BioAiResult, BioVariant } from "./types";

const MODEL = "claude-haiku-4-5-20251001";

const GOAL_LABEL: Record<BioAiInput["goal"], string> = {
  vender_mais: "vender mais",
  seguidores: "ganhar seguidores",
  autoridade: "gerar autoridade",
  contatos: "receber contatos",
};

const STYLE_LABEL: Record<BioAiInput["style"], string> = {
  profissional: "profissional",
  criativa: "criativa",
  direta: "direta",
  elegante: "elegante",
};

const RETURN_BIOS_TOOL: Anthropic.Tool = {
  name: "return_bios",
  description: "Retorna as 5 variantes de bio geradas para o Instagram.",
  input_schema: {
    type: "object",
    properties: {
      variants: {
        type: "array",
        minItems: 5,
        maxItems: 5,
        items: {
          type: "object",
          properties: {
            label: {
              type: "string",
              enum: [
                "Profissional",
                "Persuasiva",
                "Criativa",
                "Curta",
                "Com CTA",
              ],
            },
            text: { type: "string" },
          },
          required: ["label", "text"],
        },
      },
      emojiSuggestions: {
        type: "array",
        items: { type: "string" },
        minItems: 3,
        maxItems: 6,
      },
      ctaSuggestion: { type: "string" },
    },
    required: ["variants", "emojiSuggestions", "ctaSuggestion"],
  },
};

export function configured(): boolean {
  return isAiGloballyEnabled() && Boolean(process.env.ANTHROPIC_API_KEY);
}

function buildPrompt(input: BioAiInput): string {
  const audienceLine = input.audience
    ? `Público-alvo: ${input.audience}.`
    : "Público-alvo: não informado — infira a partir da atividade.";

  return `Crie uma bio para Instagram para o perfil "${input.handle}".
Atividade/o que a pessoa faz: ${input.activity}.
${audienceLine}
Objetivo principal: ${GOAL_LABEL[input.goal]}.
Estilo desejado: ${STYLE_LABEL[input.style]}.

Gere 5 variantes de bio (cada uma pronta pra colar no Instagram, usando quebras
de linha reais, no máximo 150 caracteres cada):
1. Profissional — tom sério, credibilidade.
2. Persuasiva — foco em conversão/venda.
3. Criativa — tom leve, com personalidade.
4. Curta — a mais enxuta possível, direto ao ponto.
5. Com CTA — termina com uma chamada para ação clara (WhatsApp, link na bio, DM).

Escreva em português do Brasil. Use emojis com moderação e coerentes com a
atividade. Não invente dados de contato (telefone, link) — se for mencionar
CTA, use um espaço genérico como "link na bio" ou "chama no WhatsApp".
Sugira também de 3 a 6 emojis que combinam com o perfil e uma frase curta de
CTA (chamada para ação) que a pessoa pode usar separadamente.

Use a ferramenta return_bios para responder — não escreva texto fora dela.`;
}

export async function generateBios(input: BioAiInput): Promise<BioAiResult> {
  const client = createAnthropicClient(AI_SHORT_TIMEOUT_MS);

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 1500,
    tools: [RETURN_BIOS_TOOL],
    tool_choice: { type: "tool", name: "return_bios" },
    messages: [{ role: "user", content: buildPrompt(input) }],
  });

  const toolUse = message.content.find(
    (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
  );
  if (!toolUse) {
    throw new Error("A IA não retornou o resultado esperado.");
  }

  const parsed = toolUse.input as {
    variants: BioVariant[];
    emojiSuggestions: string[];
    ctaSuggestion: string;
  };

  if (!Array.isArray(parsed.variants) || parsed.variants.length < 1) {
    throw new Error("A IA retornou um resultado incompleto.");
  }

  return {
    variants: parsed.variants,
    emojiSuggestions: parsed.emojiSuggestions ?? [],
    ctaSuggestion: parsed.ctaSuggestion ?? "",
  };
}
