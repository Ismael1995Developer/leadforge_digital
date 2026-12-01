/**
 * Origem de redirect e de link de e-mail.
 * O header Host só entra se estiver na lista, ou se for loopback no redirect.
 * Um Host arbitrário não vira destino.
 */
import {
  parseTrustedProxy,
  resolveClientIp,
} from "@backend/lib/security/client-ip";

const LOOPBACK = /^(localhost|127\.0\.0\.1)(:\d+)?$/i;

function parseOrigin(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function configuredAppOrigins(): string[] {
  const seen = new Set<string>();
  const origins: string[] = [];
  for (const raw of [
    process.env.NEXT_PUBLIC_BASE_URL,
    process.env.AUTH_URL,
    process.env.NEXTAUTH_URL,
  ]) {
    const origin = parseOrigin(raw);
    if (!origin || seen.has(origin)) continue;
    seen.add(origin);
    origins.push(origin);
  }
  return origins;
}

function isLoopbackHost(host: string): boolean {
  return LOOPBACK.test(host);
}

/** Link de e-mail. Nunca usa o Host do pedido. */
export function authorizedEmailOrigin(): string | null {
  const origins = configuredAppOrigins();
  const published = origins.find(
    (origin) => !isLoopbackHost(new URL(origin).host),
  );
  return published ?? origins[0] ?? null;
}

/**
 * Redirect. Host do pedido só vale se coincidir com uma origem configurada
 * ou se for loopback (o dev local não pode cair na porta interna).
 */
export function authorizedRedirectOrigin(
  hostHeader: string | null,
): string | null {
  const host = hostHeader?.trim().toLowerCase() ?? "";
  const origins = configuredAppOrigins();
  for (const origin of origins) {
    if (new URL(origin).host.toLowerCase() === host) return origin;
  }
  if (host && isLoopbackHost(host)) return `http://${host}`;
  return (
    origins.find((origin) => !isLoopbackHost(new URL(origin).host)) ?? null
  );
}

/**
 * IP da chave de limite. Sem o contrato `TRUSTED_PROXY`, o cliente não
 * escolhe o balde: todos caem em `direct`. Com o contrato, vale só o
 * cabeçalho escrito pelo proxy confiável (`lib/security/client-ip.ts`,
 * SEC-009); origem não validável cai em `untrusted`.
 */
export function trustedClientIp(
  req: { headers: { get(name: string): string | null } },
  env: { TRUSTED_PROXY?: string; NODE_ENV?: string } = process.env,
): string {
  if (parseTrustedProxy(env.TRUSTED_PROXY).kind === "none") return "direct";
  return resolveClientIp(req.headers, env) ?? "untrusted";
}
