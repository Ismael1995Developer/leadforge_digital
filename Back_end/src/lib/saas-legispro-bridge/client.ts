/**
 * Cliente HTTP da ponte LeadForge → Legispro. Fala só com
 * `POST {LEGISPRO_BRIDGE_URL}/api/platform/tenants/:slug/provision`, autenticado
 * por `x-platform-secret`. Nunca lança: devolve o resultado, para o job registrar
 * e repetir depois (a rota do Legispro é idempotente).
 */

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

export interface ProvisionPayload {
  name: string;
  modules: string[];
  owner: { name: string; email: string };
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
