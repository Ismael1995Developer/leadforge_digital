/**
 * LeadForge Precifica — Fase 6: geração automática de combos por IA (Claude).
 * Sugere combos coerentes a partir dos serviços cadastrados no espaço + um
 * segmento/público informado. Não persiste — devolve sugestões que o usuário
 * revê e edita antes de criar via /api/painel/combos. Mesmo padrão de bio-ai/
 * calendario-editorial/ai (Anthropic SDK + tool_choice). Server-only.
 *
 * Sem ANTHROPIC_API_KEY, `aiConfigured()` retorna false — a rota devolve 503
 * (mesmo protocolo do resto do OS). Ver memory leadforge-precifica.
 */

import Anthropic from "@anthropic-ai/sdk";
import {
  AI_SHORT_TIMEOUT_MS,
  createAnthropicClient,
} from "@backend/lib/shared/anthropic-client";
import { isAiGloballyEnabled } from "@backend/lib/ai/policy";

const MODEL = "claude-haiku-4-5-20251001";

export interface ComboAiInput {
  segment: string; // ex.: "advocacia", "beleza", "petshop"
  audience?: string; // público-alvo opcional
  level?: "entrada" | "intermediario" | "completo"; // nível do combo
  services: { id: string; name: string; description?: string | null }[];
  count?: number; // quantos combos gerar (default 3)
}

export interface ComboAiSuggestion {
  name: string;
  audience: string;
  level: string;
  description: string;
  serviceIds: string[]; // subset dos services.id enviados
}

export function aiConfigured(): boolean {
  return isAiGloballyEnabled() && Boolean(process.env.ANTHROPIC_API_KEY);
}

const RETURN_COMBOS_TOOL: Anthropic.Tool = {
  name: "return_combos",
  description:
    "Retorna as sugestões de combos, cada uma referenciando apenas os IDs de serviços fornecidos.",
  input_schema: {
    type: "object",
    properties: {
      combos: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            audience: { type: "string" },
            level: {
              type: "string",
              enum: ["entrada", "intermediario", "completo"],
            },
            description: { type: "string" },
            serviceIds: {
              type: "array",
              items: { type: "string" },
              minItems: 2,
            },
          },
          required: ["name", "audience", "level", "description", "serviceIds"],
        },
      },
    },
    required: ["combos"],
  },
};

function buildPrompt(input: ComboAiInput): string {
  const list = input.services
    .map(
      (s) =>
        `- ${s.id} :: ${s.name}${s.description ? ` — ${s.description}` : ""}`,
    )
    .join("\n");
  const levelHint = input.level
    ? `Nível dos combos: ${input.level}.`
    : "Gere combos em níveis diferentes (entrada, intermediário, completo).";
  return `Você é um consultor comercial de agência digital. Sugira ${
    input.count ?? 3
  } combos comerciais coerentes para o segmento "${input.segment}"${
    input.audience ? ` (público: ${input.audience})` : ""
  }.

Cada combo é um pacote de serviços que fazem sentido juntos, com um objetivo
comercial claro. Use APENAS os serviços listados abaixo (referencie pelo id
antes do ::) — não invente serviços novos.

${levelHint}

Serviços disponíveis:
${list}

Regras:
- Cada combo tem no mínimo 2 serviços e no máximo 6.
- Não repita o mesmo combo com nomes diferentes.
- O nome deve ser comercial (ex.: "Presença Digital Essencial", "Aceleração
  Comercial", "Autoridade Local").
- A descrição é 1-2 frases voltadas ao cliente, sem jargão técnico.
- audience: descreva o cliente ideal em uma linha.

Responda usando a ferramenta return_combos.`;
}

export async function generateCombos(
  input: ComboAiInput,
  /** Feature-045.11: o cliente desistiu → a chamada à Anthropic é cancelada. */
  signal?: AbortSignal,
): Promise<ComboAiSuggestion[]> {
  if (!aiConfigured()) {
    throw new Error("ANTHROPIC_API_KEY não configurada");
  }
  if (input.services.length < 2) {
    throw new Error("Cadastre ao menos 2 serviços antes de gerar combos.");
  }

  const client = createAnthropicClient(AI_SHORT_TIMEOUT_MS);
  const response = await client.messages.create(
    {
      model: MODEL,
      max_tokens: 2000,
      tools: [RETURN_COMBOS_TOOL],
      tool_choice: { type: "tool", name: "return_combos" },
      messages: [{ role: "user", content: buildPrompt(input) }],
    },
    { signal },
  );

  const toolUse = response.content.find((c) => c.type === "tool_use");
  if (!toolUse || toolUse.type !== "tool_use") {
    throw new Error("Resposta da IA sem tool_use.");
  }
  const payload = toolUse.input as { combos: ComboAiSuggestion[] };

  // Filtra IDs inválidos que a IA possa ter alucinado.
  const validIds = new Set(input.services.map((s) => s.id));
  return payload.combos
    .map((c) => ({
      ...c,
      serviceIds: c.serviceIds.filter((id) => validIds.has(id)),
    }))
    .filter((c) => c.serviceIds.length >= 2);
}
