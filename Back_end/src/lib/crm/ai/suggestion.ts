/**
 * Sugestão de próxima ação por IA local (Ollama) — CRM Fase 6. Mesmo host/
 * modelo/idioma de lib/prospect/ai/ollama.ts (OLLAMA_HOST/OLLAMA_MODEL,
 * temperature 0 — sugestão comercial não se beneficia de criatividade),
 * mas sem a abstração de múltiplos provedores: só existe um provedor aqui,
 * não precisa da interface `ProvedorAnalise`.
 *
 * Sob demanda (botão no painel), nunca automático: latência de dezenas de
 * segundos em CPU. Sem fallback simulado — se o Ollama não responder, o
 * erro sobe pra UI mostrar exatamente isso, nunca uma sugestão inventada.
 *
 * Timeout configurável por `OLLAMA_TIMEOUT_MS` (default 90s — requisição
 * interativa, o usuário está esperando na tela). Cada chamada mede a
 * duração total e registra em `logInfo`/`logWarn`
 * (Back_end/src/lib/observability/logger.ts) para diagnosticar lentidão (modelo,
 * tamanho do prompt, timeout vs. erro) sem precisar reproduzir o problema.
 */

import { logInfo, logWarn } from "@backend/lib/observability/logger";

const HOST_PADRAO = "http://localhost:11434";
const MODELO_PADRAO = "qwen2.5-coder:7b";
const TIMEOUT_MS_PADRAO = 90_000;
/** Teto de caracteres do prompt final — defesa contra timeline/objeção
 *  anormalmente grandes inflando o contexto enviado ao modelo (o chamador já
 *  limita a 5 eventos; isto é o limite físico de tamanho, não de itens). */
const MAX_PROMPT_CHARS = 6_000;

function host(): string {
  return (process.env.OLLAMA_HOST ?? HOST_PADRAO).replace(/\/$/, "");
}

function modelo(): string {
  return process.env.OLLAMA_MODEL ?? MODELO_PADRAO;
}

function timeoutMs(): number {
  const raw = process.env.OLLAMA_TIMEOUT_MS;
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : TIMEOUT_MS_PADRAO;
}

export interface DealSuggestionInput {
  title: string;
  stageName: string;
  temperature: string | null;
  daysInStage: number;
  clientName?: string | null;
  objectionName?: string | null;
  /** Últimas mensagens da timeline (mais recente primeiro), poucas linhas. */
  recentEvents: string[];
}

export interface DealSuggestion {
  suggestion: string;
}

function montarPrompt(input: DealSuggestionInput): string {
  const linhas = [
    `Negócio: ${input.title}${input.clientName ? ` (cliente: ${input.clientName})` : ""}`,
    `Etapa atual: ${input.stageName}`,
    `Temperatura: ${input.temperature ?? "não definida"}`,
    `Dias sem mudança de etapa: ${input.daysInStage}`,
  ];
  if (input.objectionName)
    linhas.push(`Objeção principal: ${input.objectionName}`);
  if (input.recentEvents.length > 0) {
    linhas.push("Últimos eventos:");
    for (const e of input.recentEvents) linhas.push(`- ${e}`);
  }

  return [
    "Você é um assistente de vendas B2B experiente, direto e prático.",
    "Com base nos dados do negócio abaixo, sugira a PRÓXIMA AÇÃO mais eficaz",
    "que o vendedor deveria tomar agora. Responda em português do Brasil, em",
    "no máximo 3 frases curtas, sem saudação nem explicação do raciocínio —",
    "só a recomendação prática.",
    "",
    linhas.join("\n"),
  ].join("\n");
}

interface RespostaOllama {
  response?: string;
}

/** Pedido cancelado por quem chamou (Feature-045.11): não é falha da IA. */
export class SuggestionCancelledError extends Error {
  constructor() {
    super("Sugestão cancelada.");
    this.name = "SuggestionCancelledError";
  }
}

export async function suggestNextAction(
  input: DealSuggestionInput,
  /** Feature-045.11: o cliente desistiu → o Ollama para de gerar. */
  signal?: AbortSignal,
): Promise<DealSuggestion> {
  const timeout = timeoutMs();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let cancelledByClient = false;
  const onClientAbort = () => {
    cancelledByClient = true;
    controller.abort();
  };
  if (signal?.aborted) onClientAbort();
  else signal?.addEventListener("abort", onClientAbort, { once: true });

  let prompt = montarPrompt(input);
  const truncated = prompt.length > MAX_PROMPT_CHARS;
  if (truncated) prompt = prompt.slice(0, MAX_PROMPT_CHARS);

  const startedAt = Date.now();
  const logContext = {
    scope: "crm" as const,
    action: "ollama-suggestion",
    metadata: {
      model: modelo(),
      promptChars: prompt.length,
      truncated,
      timeoutMs: timeout,
    },
  };

  try {
    const resposta = await fetch(`${host()}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelo(),
        prompt,
        stream: false,
        options: { temperature: 0 },
      }),
    });

    if (!resposta.ok) {
      throw new Error(
        `Ollama respondeu ${resposta.status}. Confirme que o serviço está ativo em ${host()} e que o modelo "${modelo()}" foi baixado.`,
      );
    }

    const dados = (await resposta.json()) as RespostaOllama;
    if (!dados.response?.trim()) {
      throw new Error("Ollama devolveu resposta vazia.");
    }

    const durationMs = Date.now() - startedAt;
    // INFO só loga em console/arquivo (não polui o banco); ainda dá pra
    // correlacionar tamanho do prompt x latência sem precisar reproduzir.
    void logInfo({
      ...logContext,
      message: "Sugestão de próxima ação gerada.",
      metadata: { ...logContext.metadata, durationMs, outcome: "ok" },
    });

    return { suggestion: dados.response.trim() };
  } catch (erro) {
    const durationMs = Date.now() - startedAt;
    // Cancelado pelo usuário: nada a registrar como falha.
    if (cancelledByClient) throw new SuggestionCancelledError();
    const isTimeout = erro instanceof Error && erro.name === "AbortError";
    // WARN persiste no TechnicalLogEvent — lentidão/erro de IA merece ficar
    // consultável (Fase 7), não só no console do processo.
    void logWarn({
      ...logContext,
      message: isTimeout
        ? "Sugestão de próxima ação excedeu o timeout no Ollama."
        : "Sugestão de próxima ação falhou.",
      metadata: {
        ...logContext.metadata,
        durationMs,
        outcome: isTimeout ? "timeout" : "error",
      },
      error: erro,
    });

    if (isTimeout) {
      throw new Error(
        `Sugestão excedeu ${Math.round(timeout / 1000)}s no Ollama. Tente novamente ou use um modelo menor.`,
      );
    }
    throw erro;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onClientAbort);
  }
}
