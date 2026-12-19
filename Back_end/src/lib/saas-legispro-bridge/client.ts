/**
 * Cliente HTTP da ponte LeadForge → Legispro. Fala só com
 * `POST {LEGISPRO_BRIDGE_URL}/api/platform/tenants/:slug/provision`, autenticado
 * por `x-platform-secret`. Nunca lança: devolve o resultado, para o job registrar
 * e repetir depois (a rota do Legispro é idempotente).
 */

import { z } from "zod";
import type { WelcomePlan } from "./welcome-plan";
import { parseLegisproCapacity, type LegisproCapacity } from "./capacity";
import { parseLegisproFacts, type LegisproFacts } from "./facts";
import type { LegisproLimits } from "./modules";
import {
  parseLegisproPlatformUsage,
  parseLegisproTenantUsage,
  type LegisproPlatformUsage,
  type LegisproTenantUsage,
} from "./provider-usage";
import type { LegisproHiring } from "./hiring";

export interface BridgeConfig {
  baseUrl: string;
  secret: string;
}

/** Sem URL e segredo a ponte fica inerte (ambiente local, produção sem Legispro). */
export function readBridgeConfig(
  env: NodeJS.ProcessEnv = process.env,
): BridgeConfig | null {
  const baseUrl = env.LEGISPRO_BRIDGE_URL?.trim().replace(/\/+$/, "");
  const secret = env.LEGISPRO_PLATFORM_SECRET?.trim();
  if (!baseUrl || !secret) return null;
  if (!/^https?:\/\//i.test(baseUrl)) return null;
  return { baseUrl, secret };
}

let warnedInert = false;

/**
 * A ponte inerte (Feature-033.D1) era silenciosa: o cliente criava a conta, nada
 * acontecia no LegisPro e não havia nada nos logs. Avisa UMA vez por processo,
 * sem expor valor de variável.
 */
export function warnBridgeInertOnce(
  env: Readonly<Record<string, string | undefined>> = process.env,
  log: (message: string) => void = (m) => console.warn(m),
): boolean {
  if (warnedInert || readBridgeConfig(env as NodeJS.ProcessEnv)) return false;
  warnedInert = true;
  log(
    "[legispro-bridge] inerte: defina LEGISPRO_BRIDGE_URL (https://…) e LEGISPRO_PLATFORM_SECRET para criar escritórios e liberar módulos no LegisPro.",
  );
  return true;
}

/** Só testes. */
export function resetBridgeWarningForTests(): void {
  warnedInert = false;
}

export interface ProvisionPayload {
  name: string;
  modules: string[];
  owner: {
    name: string;
    email: string;
    passwordless?: boolean;
    /**
     * Feature-049 (ECA Digital): quando o titular declarou maioridade aqui.
     * Só o momento e a versão — a data de nascimento não sai da LeadForge.
     * LegisPro antigo ignora.
     */
    adultDeclaredAt?: string;
    adultDeclarationVersion?: string;
    /**
     * Feature-074.5: a LeadForge conhece a data de nascimento do titular. Só o
     * booleano: a data não sai daqui. O LegisPro encerra os lembretes do
     * titular. LegisPro antigo ignora.
     */
    birthDateKnown?: boolean;
  };
  /** Cotas do plano em operação. LegisPro antigo ignora chaves que não conhece. */
  limits?: LegisproLimits;
  /**
   * A5.6: instante (ISO) em que a LeadForge calculou este direito. O LegisPro
   * ignora envio mais antigo que o já gravado (sincronização atrasada não
   * desfaz upgrade nem devolve cota de extra vencido). LegisPro antigo ignora.
   */
  syncedAt?: string;
  /**
   * A5.6: `read_only` quando nenhum módulo do escritório pode gravar (carência
   * vencida, assinatura encerrada). O LegisPro aplica no servidor: consulta e
   * regularização seguem; cadastro e alteração são recusados. LegisPro antigo
   * ignora o campo.
   */
  commercialMode?: "normal" | "read_only";
  /**
   * Feature-048.5: acesso do escritório (`active`, `awaiting_payment` ou
   * `suspended_refund`). Só o servidor da LeadForge decide; o LegisPro aplica no
   * login (048.6). LegisPro antigo ignora o campo.
   */
  access?: "active" | "awaiting_payment" | "suspended_refund";
  /**
   * Contratação confirmada vigente (só com `access: "active"` e pagamento
   * confirmado). O LegisPro reinicia o aprendizado do escritório só quando
   * chega uma contratação DIFERENTE e mais recente que a registrada. Sem
   * valores nem dados do pagador. LegisPro antigo ignora o campo.
   * Contrato: docs/features/PONTE-LEGISPRO-CONTRATACAO.md.
   */
  hiring?: LegisproHiring;
  /**
   * Feature-074.3d: fim do teste grátis (ISO) para o painel mostrar "Teste
   * até …" no horário de Brasília. `null` = sem teste a mostrar (nunca houve
   * ou já pagou): o LegisPro apaga o aviso. Ausente = LeadForge antiga, nada
   * muda. Informativo: quem decide o acesso continua sendo `access`.
   */
  trialEndsAt?: string | null;
  /**
   * Plano contratado e oferta de upgrade para o e-mail de boas-vindas
   * (Feature-037). Opcional: Legispro antigo ignora; `null` = sem bloco.
   */
  plan?: WelcomePlan | null;
}

export type BridgeResult =
  | { kind: "ok"; ownerCreated: boolean; ownerEmailSent: boolean | null }
  | { kind: "rejected"; status: number; error: string }
  | { kind: "unreachable" };

const TIMEOUT_MS = 10_000;

export async function provisionLegisproTenant(
  config: BridgeConfig,
  slug: string,
  payload: ProvisionPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<BridgeResult> {
  try {
    const response = await fetchImpl(
      `${config.baseUrl}/api/platform/tenants/${encodeURIComponent(slug)}/provision`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-platform-secret": config.secret,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      ownerCreated?: boolean;
      ownerEmailSent?: boolean | null;
    };
    if (response.ok && body.ok) {
      return {
        kind: "ok",
        ownerCreated: Boolean(body.ownerCreated),
        ownerEmailSent: body.ownerEmailSent ?? null,
      };
    }
    return {
      kind: "rejected",
      status: response.status,
      error: typeof body.error === "string" ? body.error : "UNKNOWN",
    };
  } catch {
    return { kind: "unreachable" };
  }
}

/** Status do SIJ no Legispro (token da plataforma): só status, nunca o token. */
export interface LegisproSijStatus {
  configured: boolean;
  check:
    | "ok"
    | "auth"
    | "rate_limit"
    | "upstream"
    | "bad_request"
    | "not_configured";
  checkedAt?: string;
  sampleTotal?: number | null;
}

export type SijStatusResult =
  | { kind: "ok"; sij: LegisproSijStatus }
  | { kind: "bridge_off" }
  | { kind: "rejected"; status: number }
  | { kind: "unreachable" };

/**
 * Consulta `GET {LEGISPRO_BRIDGE_URL}/api/platform/sij/status` (Feature-025,
 * tela do master). Nunca lança.
 */
export async function fetchLegisproSijStatus(
  config: BridgeConfig | null,
  fetchImpl: typeof fetch = fetch,
): Promise<SijStatusResult> {
  if (!config) return { kind: "bridge_off" };
  try {
    const response = await fetchImpl(
      `${config.baseUrl}/api/platform/sij/status`,
      {
        method: "GET",
        headers: { "x-platform-secret": config.secret },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      sij?: LegisproSijStatus;
    };
    if (response.ok && body.ok && body.sij)
      return { kind: "ok", sij: body.sij };
    return { kind: "rejected", status: response.status };
  } catch {
    return { kind: "unreachable" };
  }
}

export type CapacityResult =
  | { kind: "ok"; capacity: LegisproCapacity }
  | { kind: "bridge_off" }
  | { kind: "rejected"; status: number }
  | { kind: "unreachable" };

/**
 * Consulta `GET {LEGISPRO_BRIDGE_URL}/api/platform/capacity`. Nunca lança.
 * Corpo fora do formato vira recusa, sem número inventado.
 */
export async function fetchLegisproCapacity(
  config: BridgeConfig | null,
  fetchImpl: typeof fetch = fetch,
): Promise<CapacityResult> {
  if (!config) return { kind: "bridge_off" };
  try {
    const response = await fetchImpl(
      `${config.baseUrl}/api/platform/capacity`,
      {
        method: "GET",
        headers: { "x-platform-secret": config.secret },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      capacity?: unknown;
    };
    if (!response.ok || !body.ok) {
      return { kind: "rejected", status: response.status };
    }
    const capacity = parseLegisproCapacity(body.capacity);
    return capacity
      ? { kind: "ok", capacity }
      : { kind: "rejected", status: 422 };
  } catch {
    return { kind: "unreachable" };
  }
}

export type FactsResult =
  | { kind: "ok"; facts: LegisproFacts }
  | { kind: "rejected"; status: number }
  | { kind: "unreachable" };

/**
 * Lê `GET /api/platform/tenants/:slug/facts` (Feature-052.1). Só leitura; o
 * corpo passa por `parseLegisproFacts` e o que não for número/data é
 * descartado. Nunca lança: LegisPro antigo (404) ou fora do ar não derruba o
 * sync.
 */
export async function fetchLegisproFacts(
  config: BridgeConfig,
  slug: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FactsResult> {
  try {
    const response = await fetchImpl(
      `${config.baseUrl}/api/platform/tenants/${encodeURIComponent(slug)}/facts`,
      {
        method: "GET",
        headers: { "x-platform-secret": config.secret },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      facts?: unknown;
    };
    if (!response.ok || !body.ok) {
      return { kind: "rejected", status: response.status };
    }
    const facts = parseLegisproFacts(body.facts);
    return facts ? { kind: "ok", facts } : { kind: "rejected", status: 422 };
  } catch {
    return { kind: "unreachable" };
  }
}

/* ---------- Feature-068.1: consumo dos provedores ---------- */

export type ProviderUsageResult<T> =
  | { kind: "ok"; usage: T }
  | { kind: "bridge_off" }
  /** 404 = LegisPro sem a rota ou escritório inexistente; 422 = fora do contrato. */
  | { kind: "rejected"; status: number }
  | { kind: "unreachable" };

export interface UsagePeriod {
  /** Dias de São Paulo (AAAA-MM-DD), inclusivos, até 92. */
  from: string;
  to: string;
}

async function fetchUsage<T extends { period: UsagePeriod }>(
  config: BridgeConfig | null,
  period: UsagePeriod,
  tenantSlug: string | null,
  parse: (raw: unknown) => T | null,
  fetchImpl: typeof fetch,
): Promise<ProviderUsageResult<T>> {
  if (!config) return { kind: "bridge_off" };
  try {
    const query = new URLSearchParams({ from: period.from, to: period.to });
    if (tenantSlug !== null) query.set("tenantSlug", tenantSlug);
    const response = await fetchImpl(
      `${config.baseUrl}/api/platform/providers/v1/usage?${query.toString()}`,
      {
        method: "GET",
        headers: { "x-platform-secret": config.secret },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!response.ok) return { kind: "rejected", status: response.status };
    const usage = parse(await response.json().catch(() => null));
    // Resposta de outro período é recusada: viraria custo no mês errado.
    if (
      !usage ||
      usage.period.from !== period.from ||
      usage.period.to !== period.to
    ) {
      return { kind: "rejected", status: 422 };
    }
    return { kind: "ok", usage };
  } catch {
    return { kind: "unreachable" };
  }
}

/**
 * Lê `GET /api/platform/providers/v1/usage`: total da conta do fornecedor, por
 * dia. Só leitura no LegisPro (não consulta o fornecedor). Nunca lança.
 */
export function fetchLegisproProviderUsage(
  config: BridgeConfig | null,
  period: UsagePeriod,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderUsageResult<LegisproPlatformUsage>> {
  return fetchUsage(
    config,
    period,
    null,
    parseLegisproPlatformUsage,
    fetchImpl,
  );
}

/** O mesmo para UM escritório: OABs, entregas e retroativo. Nunca lança. */
export function fetchLegisproTenantUsage(
  config: BridgeConfig | null,
  tenantSlug: string,
  period: UsagePeriod,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderUsageResult<LegisproTenantUsage>> {
  return fetchUsage(
    config,
    period,
    tenantSlug,
    parseLegisproTenantUsage,
    fetchImpl,
  );
}

/* ---------- Feature-064: alcance e ciência dos avisos de manutenção ---------- */

const receiptsSchema = z.object({
  ok: z.literal(true),
  items: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
        reached: z.number().int().min(0),
        acknowledged: z.number().int().min(0),
      }),
    )
    .max(100),
});

export type AnnouncementReceiptsResult =
  | {
      kind: "ok";
      counts: Map<string, { reached: number; acknowledged: number }>;
    }
  | { kind: "bridge_off" }
  | { kind: "rejected"; status: number }
  | { kind: "unreachable" };

/**
 * Lê `GET /api/platform/comunicacao/recibos?ids=` do LegisPro: quantos
 * usuários viram e quantos confirmaram cada aviso, somados entre escritórios.
 * Só números (nenhum usuário, nenhum escritório). Nunca lança: a Gestão SaaS
 * mostra "indisponível" em vez de quebrar.
 */
export async function fetchLegisproAnnouncementReceipts(
  config: BridgeConfig | null,
  ids: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<AnnouncementReceiptsResult> {
  if (!config) return { kind: "bridge_off" };
  if (ids.length === 0) return { kind: "ok", counts: new Map() };
  try {
    const query = new URLSearchParams({ ids: ids.slice(0, 100).join(",") });
    const response = await fetchImpl(
      `${config.baseUrl}/api/platform/comunicacao/recibos?${query.toString()}`,
      {
        method: "GET",
        headers: { "x-platform-secret": config.secret },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!response.ok) return { kind: "rejected", status: response.status };
    const parsed = receiptsSchema.safeParse(
      await response.json().catch(() => null),
    );
    if (!parsed.success) return { kind: "rejected", status: 422 };
    return {
      kind: "ok",
      counts: new Map(
        parsed.data.items.map((item) => [
          item.id,
          // Confirmado nunca passa de alcançado (cada ciência também é alcance).
          {
            reached: Math.max(item.reached, item.acknowledged),
            acknowledged: item.acknowledged,
          },
        ]),
      ),
    };
  } catch {
    return { kind: "unreachable" };
  }
}

/* ---------- Feature-063: ações da equipe no monitoramento SIJ ---------- */

export type ActivationActionResult =
  | { kind: "ok" }
  | { kind: "bridge_off" }
  /** 4xx definitivo (transição recusada, corpo inválido): não repetir. */
  | { kind: "rejected"; status: number; error: string }
  /** Rede, 5xx, 408 ou 429: repetir com a MESMA chave. */
  | { kind: "retry"; status?: number };

/**
 * `POST {LEGISPRO_BRIDGE_URL}/api/platform/sij/v1/activation-requests/:id/:acao`
 * com `Idempotency-Key`: repetir a mesma chave não repete o efeito no LegisPro.
 * Nunca lança.
 */
export async function postLegisproActivationAction(
  config: BridgeConfig | null,
  legisproRequestId: number,
  action: string,
  body: Record<string, unknown>,
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ActivationActionResult> {
  if (!config) return { kind: "bridge_off" };
  try {
    const response = await fetchImpl(
      `${config.baseUrl}/api/platform/sij/v1/activation-requests/${legisproRequestId}/${encodeURIComponent(action)}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-platform-secret": config.secret,
          "idempotency-key": idempotencyKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (response.ok) return { kind: "ok" };
    const status = response.status;
    if (status >= 500 || status === 408 || status === 429) {
      return { kind: "retry", status };
    }
    const payload = (await response.json().catch(() => ({}))) as {
      error?: unknown;
    };
    return {
      kind: "rejected",
      status,
      error:
        typeof payload.error === "string"
          ? payload.error.slice(0, 60)
          : `HTTP_${status}`,
    };
  } catch {
    return { kind: "retry" };
  }
}
