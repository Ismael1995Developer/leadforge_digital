/**
 * Anti-bot no login via Cloudflare Turnstile. É OPT-IN por ambiente:
 * - Sem `TURNSTILE_SECRET_KEY` → `verifyTurnstile` passa direto (desabilitado).
 * - Com a chave → exige um token válido (verificado no siteverify da Cloudflare).
 *
 * Chaves lidas em RUNTIME (não use NEXT_PUBLIC_*, que é inlined no build). A
 * `TURNSTILE_SITE_KEY` é entregue ao cliente por /api/turnstile.
 * Escape hatch: se travar, remova `TURNSTILE_SECRET_KEY` do .env e reinicie.
 */

const SECRET = process.env.TURNSTILE_SECRET_KEY;
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function turnstileEnabled(): boolean {
  return Boolean(SECRET);
}

export async function verifyTurnstile(
  token: string | undefined,
  ip?: string,
): Promise<boolean> {
  return (await checkTurnstile(token, ip)).ok;
}

/**
 * Motivo da recusa (Feature-036), para a tela dizer o que fazer em vez de uma
 * mensagem genérica. Nunca contém o token.
 * - `missing`: sem token (o botão nem devia ter sido liberado);
 * - `expired`: token vencido ou já usado (`timeout-or-duplicate`) → pedir outro;
 * - `invalid`: token recusado pela Cloudflare;
 * - `hostname`: token emitido para outro domínio;
 * - `unavailable`: siteverify fora/lento → tentar de novo.
 */
export type TurnstileFailure =
  | "missing"
  | "expired"
  | "invalid"
  | "hostname"
  | "unavailable";

export const TURNSTILE_TIMEOUT_MS = 5_000;

/** `www.` e sem `www.` são o mesmo site. */
const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "");

export async function checkTurnstile(
  token: string | undefined,
  ip?: string,
  options: {
    secret?: string | undefined;
    expectedHostnames?: readonly string[];
    fetchFn?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<{ ok: true } | { ok: false; reason: TurnstileFailure }> {
  const secret = "secret" in options ? options.secret : SECRET;
  if (!secret) return { ok: true }; // não configurado → não bloqueia
  if (!token) return { ok: false, reason: "missing" };
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? TURNSTILE_TIMEOUT_MS,
  );
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set("remoteip", ip);
    const res = await (options.fetchFn ?? fetch)(VERIFY_URL, {
      method: "POST",
      body,
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, reason: "unavailable" };
    const data = (await res.json()) as {
      success?: boolean;
      hostname?: string;
      "error-codes"?: string[];
    };
    if (data.success !== true) {
      const codes = data["error-codes"] ?? [];
      if (codes.includes("timeout-or-duplicate")) {
        return { ok: false, reason: "expired" };
      }
      if (codes.includes("internal-error")) {
        return { ok: false, reason: "unavailable" };
      }
      return { ok: false, reason: "invalid" };
    }
    const expected = (options.expectedHostnames ?? []).map(bareHost);
    if (
      expected.length > 0 &&
      data.hostname &&
      !expected.includes(bareHost(data.hostname))
    ) {
      return { ok: false, reason: "hostname" };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}
