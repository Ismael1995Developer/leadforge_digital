/**
 * Defesa de requisições que mudam estado e usam cookie de sessão (CSRF).
 * Função pura: recebe os cabeçalhos já lidos. O projeto não tinha um guard
 * único; este vale para as rotas de assinatura SaaS.
 *
 * Exige corpo JSON (o navegador só o envia entre origens depois de um
 * preflight que a API não libera), `Origin` presente e igual a uma origem
 * configurada (ou loopback quando permitido), e recusa `Sec-Fetch-Site`
 * cross-site.
 */

export type RequestGuardReason =
  | "content_type"
  | "origin_missing"
  | "origin_not_allowed"
  | "cross_site";

export class RequestGuardError extends Error {
  readonly reason: RequestGuardReason;
  readonly status = 403;
  constructor(reason: RequestGuardReason) {
    super("Requisição recusada.");
    this.name = "RequestGuardError";
    this.reason = reason;
  }
}

const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

export function assertSameOriginJson(input: {
  contentType: string | null;
  origin: string | null;
  secFetchSite: string | null;
  allowedOrigins: readonly string[];
  allowLoopback: boolean;
}): void {
  if (!/^application\/json(\s*;|$)/i.test(input.contentType?.trim() ?? "")) {
    throw new RequestGuardError("content_type");
  }
  const fetchSite = input.secFetchSite?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    throw new RequestGuardError("cross_site");
  }
  const origin = input.origin?.trim();
  if (!origin) throw new RequestGuardError("origin_missing");
  const allowed =
    input.allowedOrigins.includes(origin) ||
    (input.allowLoopback && LOOPBACK.test(origin));
  if (!allowed) throw new RequestGuardError("origin_not_allowed");
}
