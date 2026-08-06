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
 */

const HOST_PADRAO = "http://localhost:11434";
const MODELO_PADRAO = "qwen2.5-coder:7b";
const TIMEOUT_MS = 60_000;

function host(): string {
  return (process.env.OLLAMA_HOST ?? HOST_PADRAO).replace(/\/$/, "");
}

function modelo(): string {
  return process.env.OLLAMA_MODEL ?? MODELO_PADRAO;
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

export async function suggestNextAction(
  input: DealSuggestionInput,
): Promise<DealSuggestion> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const resposta = await fetch(`${host()}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelo(),
        prompt: montarPrompt(input),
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

    return { suggestion: dados.response.trim() };
  } catch (erro) {
    if (erro instanceof Error && erro.name === "AbortError") {
      throw new Error(
        `Sugestão excedeu ${Math.round(TIMEOUT_MS / 1000)}s no Ollama. Tente novamente ou use um modelo menor.`,
      );
    }
    throw erro;
  } finally {
    clearTimeout(timer);
  }
}
