/**
 * Autenticação da ponte Legispro → LeadForge (Feature-027.5): o Legispro manda
 * `x-platform-secret` igual a `LEGISPRO_PLATFORM_SECRET` (o mesmo segredo que a
 * LeadForge usa para falar com ele). Comparação em tempo constante; sem
 * segredo configurado (ou curto demais), a ponte fica desligada.
 */
import { createHash, timingSafeEqual } from "node:crypto";

export function platformSecretValid(
  header: string | null | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const secret = env.LEGISPRO_PLATFORM_SECRET?.trim();
  if (!secret || secret.length < 32 || !header) return false;
  const a = createHash("sha256").update(header).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

const TENANT_SLUG = /^org-([A-Za-z0-9_-]{8,40})$/;

/** `org-<organizationId>` (slug do tenant no Legispro) → id da organização. */
export function organizationIdFromTenantSlug(slug: unknown): string | null {
  if (typeof slug !== "string") return null;
  return TENANT_SLUG.exec(slug)?.[1] ?? null;
}
