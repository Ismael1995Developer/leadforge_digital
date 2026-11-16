/**
 * Avisos de negócio do SaaS no sino (Feature-035): link interno e cor do ponto
 * pela severidade, ambos lidos de `metadata` (gravado por destinatário em
 * `Back_end/src/lib/saas-notifications/notify.ts`).
 */

export interface SaasNotificationLike {
  entityType: string | null;
  metadata?: unknown;
}

/** Link interno do aviso do SaaS — só caminho do próprio painel. */
export function saasNotificationHref(n: SaasNotificationLike): string | null {
  if (n.entityType !== "saas_organization") return null;
  const href =
    n.metadata && typeof n.metadata === "object"
      ? (n.metadata as { href?: unknown }).href
      : undefined;
  return typeof href === "string" && /^\/dashboard(\/|$)/.test(href)
    ? href
    : null;
}

/** Cor do ponto de não lido pela severidade (avisos do SaaS). */
export function severityDotClass(n: SaasNotificationLike): string {
  const severity =
    n.metadata && typeof n.metadata === "object"
      ? (n.metadata as { severity?: unknown }).severity
      : undefined;
  if (severity === "alto") return "bg-red-400";
  if (severity === "aviso") return "bg-amber-400";
  return "bg-cyan-400";
}
