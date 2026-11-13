/**
 * Gateway de IA dos SaaS (Feature-027.4) — o ÚNICO caminho de uma organização
 * SaaS até um modelo. A IA da agência (`lib/ai/policy.ts`, trava 017.4c)
 * continua proibida ao SaaS; isto é uma liberação separada e explícita.
 *
 * Ordem (cada passo recusa sem gastar nada):
 *  1. kill switch `SAAS_AI_ENABLED=true`;
 *  2. termos de IA aceitos pelo titular na versão vigente;
 *  3. modelo ativo, do roteador, liberado para o plano da organização;
 *  4. RESERVA do custo máximo (entrada estimada por cima + `max_tokens`) como
 *     débito — sem saldo, recusa (402). Duas chamadas simultâneas nunca gastam
 *     além do saldo: a reserva passa pela trava da carteira;
 *  5. chamada ao roteador só com provedores sem coleta e retenção zero;
 *  6. débito real pelos tokens medidos: a sobra da reserva volta como ajuste;
 *     falha na chamada devolve a reserva inteira.
 *
 * LGPD: o texto e a resposta NUNCA são gravados nem logados — o razão guarda só
 * tarefa, modelo, tokens e custo.
 */
import { prisma } from "@backend/lib/prisma";
import { logCritical } from "@backend/lib/observability/logger";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import { costCents } from "./catalog";
import { OPENROUTER_BASE_URL, routerApiKey } from "./router";
import {
  AI_TASK_SPECS,
  estimateInputTokens,
  normalizeTaskInput,
  parseCadastroProposal,
  type AiTask,
  type CadastroProposal,
} from "./tasks";
import { aiTermsAccepted } from "./terms";
import { AiWalletError, applyAiLedgerEntry } from "./wallet";

const CALL_TIMEOUT_MS = 60_000;
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

export type AiGatewayErrorCode =
  | "DISABLED"
  | "TERMS_REQUIRED"
  | "MODEL_UNAVAILABLE"
  | "ROUTER_KEY_MISSING"
  | "INSUFFICIENT_BALANCE"
  | "INVALID_INPUT"
  | "PROVIDER_FAILED";

export class AiGatewayError extends Error {
  constructor(
    readonly code: AiGatewayErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AiGatewayError";
  }
}

type Env = Readonly<Record<string, string | undefined>>;

export function saasAiEnabled(env: Env = process.env): boolean {
  return env.SAAS_AI_ENABLED?.trim().toLowerCase() === "true";
}

/** Retenção zero é o padrão; só `SAAS_AI_REQUIRE_ZDR=false` relaxa. */
export function requireZdr(env: Env = process.env): boolean {
  return env.SAAS_AI_REQUIRE_ZDR?.trim().toLowerCase() !== "false";
}

export interface AiModelOption {
  id: string;
  label: string;
  inputCentsPerMTok: number;
  outputCentsPerMTok: number;
}

/** Modelos que a organização pode usar no plano atual (para a tela escolher). */
export async function listModelsForPackage(
  packageCode: string,
): Promise<AiModelOption[]> {
  return prisma.saasAiModel.findMany({
    where: {
      active: true,
      provider: "openrouter",
      packages: { has: packageCode },
    },
    orderBy: [{ outputCentsPerMTok: "asc" }, { label: "asc" }],
    select: {
      id: true,
      label: true,
      inputCentsPerMTok: true,
      outputCentsPerMTok: true,
    },
  });
}

export interface RunAiTaskInput {
  organizationId: string;
  productKey: "leadforge_flow" | "erp_juridico";
  task: AiTask;
  text: string;
  /** Id do modelo no catálogo; sem ele, o mais barato do plano. */
  modelRef?: string | null;
  /** Identificador da chamada (idempotência dos lançamentos). */
  requestId: string;
}

export interface RunAiTaskResult {
  task: AiTask;
  model: { id: string; label: string };
  /** Texto da proposta (resumo ou texto corrigido). */
  output: string;
  /** Só em `preencher_cadastro`: campos propostos. */
  cadastro?: CadastroProposal;
  tokens: { input: number; output: number };
  costCents: number;
  balanceCents: number;
}

interface Deps {
  fetchImpl?: typeof fetch;
  env?: Env;
  now?: Date;
}

export async function runSaasAiTask(
  input: RunAiTaskInput,
  deps: Deps = {},
): Promise<RunAiTaskResult> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? new Date();
  if (!saasAiEnabled(env)) {
    throw new AiGatewayError("DISABLED", "A IA não está habilitada.", 503);
  }
  if (!REQUEST_ID.test(input.requestId)) {
    throw new AiGatewayError("INVALID_INPUT", "identificador inválido", 400);
  }
  let text: string;
  try {
    text = normalizeTaskInput(input.task, input.text);
  } catch (error) {
    throw new AiGatewayError(
      "INVALID_INPUT",
      error instanceof Error ? error.message : "texto inválido",
      400,
    );
  }
  if (!(await aiTermsAccepted(input.organizationId))) {
    throw new AiGatewayError(
      "TERMS_REQUIRED",
      "O titular da conta precisa aceitar os termos de IA.",
      409,
    );
  }

  const scope = AuthorizedOrganizationScope.fromLoadedRow({
    id: input.organizationId,
  });
  const rights = await loadEffectiveRights(prisma, scope, input.productKey, {
    now,
  });
  const options = await listModelsForPackage(rights.packageCode);
  const model = input.modelRef
    ? options.find((m) => m.id === input.modelRef)
    : options[0];
  if (!model) {
    throw new AiGatewayError(
      "MODEL_UNAVAILABLE",
      "Nenhum modelo de IA disponível no seu plano.",
      409,
    );
  }
  const row = await prisma.saasAiModel.findUniqueOrThrow({
    where: { id: model.id },
    select: { modelId: true },
  });
  const key = routerApiKey(env);
  if (!key) {
    throw new AiGatewayError(
      "ROUTER_KEY_MISSING",
      "A IA está temporariamente indisponível.",
      503,
    );
  }

  const spec = AI_TASK_SPECS[input.task];
  const reserve = Math.max(
    1,
    costCents(model, {
      input: estimateInputTokens(input.task, text),
      output: spec.maxOutputTokens,
    }),
  );
  const ledgerBase = {
    organizationId: input.organizationId,
    meta: { task: input.task, model: row.modelId, requestId: input.requestId },
  };
  try {
    const reserved = await applyAiLedgerEntry({
      ...ledgerBase,
      kind: "debit_usage",
      amountCents: -reserve,
      idempotencyKey: `use:${input.requestId}:reserve`,
      reason: "Reserva de uso de IA",
    });
    // Mesmo identificador de novo: a chamada já foi feita (ou está em curso).
    // Repetir chamaria o modelo outra vez sem cobrança.
    if (!reserved.created) {
      throw new AiGatewayError(
        "INVALID_INPUT",
        "Esta solicitação já foi processada.",
        409,
      );
    }
  } catch (error) {
    if (error instanceof AiGatewayError) throw error;
    if (
      error instanceof AiWalletError &&
      error.code === "IDEMPOTENCY_CONFLICT"
    ) {
      throw new AiGatewayError(
        "INVALID_INPUT",
        "Esta solicitação já foi processada.",
        409,
      );
    }
    if (
      error instanceof AiWalletError &&
      error.code === "INSUFFICIENT_BALANCE"
    ) {
      throw new AiGatewayError(
        "INSUFFICIENT_BALANCE",
        "Saldo de IA insuficiente. Faça uma recarga.",
        402,
      );
    }
    throw error;
  }

  const refund = async (amountCents: number, reason: string) => {
    if (amountCents <= 0) return;
    await applyAiLedgerEntry({
      ...ledgerBase,
      kind: "adjustment",
      amountCents,
      idempotencyKey: `use:${input.requestId}:refund`,
      reason,
    }).catch((error) =>
      logCritical({
        scope: "saas-ai",
        action: "refund-failed",
        message: "Não foi possível devolver a sobra da reserva de IA.",
        metadata: {
          organizationId: input.organizationId,
          requestId: input.requestId,
          amountCents,
          error: error instanceof Error ? error.name : "unknown",
        },
      }).catch(() => undefined),
    );
  };

  let completion: { output: string; tokens: { input: number; output: number } };
  try {
    completion = await callRouter(
      {
        key,
        model: row.modelId,
        system: spec.system,
        text,
        maxTokens: spec.maxOutputTokens,
        zdr: requireZdr(env),
      },
      deps.fetchImpl ?? fetch,
    );
  } catch {
    await refund(reserve, "Devolução: a chamada de IA falhou");
    throw new AiGatewayError(
      "PROVIDER_FAILED",
      "A IA não respondeu agora. Nada foi cobrado; tente de novo.",
      502,
    );
  }

  // Débito real: nunca acima da reserva (a reserva é o teto combinado).
  const actual = Math.min(
    reserve,
    Math.max(1, costCents(model, completion.tokens)),
  );
  await refund(reserve - actual, "Devolução da sobra da reserva de IA");
  const wallet = await prisma.saasAiWallet.findUnique({
    where: { organizationId: input.organizationId },
    select: { balanceCents: true },
  });

  return {
    task: input.task,
    model: { id: model.id, label: model.label },
    output: completion.output,
    ...(input.task === "preencher_cadastro"
      ? { cadastro: parseCadastroProposal(completion.output) }
      : {}),
    tokens: completion.tokens,
    costCents: actual,
    balanceCents: wallet?.balanceCents ?? 0,
  };
}

/** Chamada ao roteador (formato chat completions). Lança em qualquer falha. */
export async function callRouter(
  args: {
    key: string;
    model: string;
    system: string;
    text: string;
    maxTokens: number;
    zdr: boolean;
  },
  fetchImpl: typeof fetch,
): Promise<{ output: string; tokens: { input: number; output: number } }> {
  const res = await fetchImpl(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${args.key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: args.model,
      messages: [
        { role: "system", content: args.system },
        { role: "user", content: args.text },
      ],
      max_tokens: args.maxTokens,
      temperature: 0.2,
      // Só provedores que não guardam nem treinam com o dado (LGPD).
      provider: {
        data_collection: "deny",
        ...(args.zdr ? { zdr: true } : {}),
      },
    }),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`status ${res.status}`);
  const body = (await res.json()) as {
    choices?: { message?: { content?: unknown } }[];
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
  };
  const output = body.choices?.[0]?.message?.content;
  const inputTokens = Number(body.usage?.prompt_tokens);
  const outputTokens = Number(body.usage?.completion_tokens);
  if (
    typeof output !== "string" ||
    !Number.isSafeInteger(inputTokens) ||
    !Number.isSafeInteger(outputTokens) ||
    inputTokens < 0 ||
    outputTokens < 0
  ) {
    throw new Error("resposta sem conteúdo ou sem uso medido");
  }
  return {
    output: output.trim(),
    tokens: { input: inputTokens, output: outputTokens },
  };
}
