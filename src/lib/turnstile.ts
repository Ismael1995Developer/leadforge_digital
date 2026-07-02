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
  if (!SECRET) return true; // não configurado → não bloqueia
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret: SECRET, response: token });
    if (ip) body.set("remoteip", ip);
    const res = await fetch(VERIFY_URL, { method: "POST", body });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}
