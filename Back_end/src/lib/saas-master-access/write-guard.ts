/**
 * Trava de somente leitura do modo suporte (Feature-030). Puro: roda no
 * middleware do Next (sem Prisma, sem Node). O cookie `lf_support` só RESTRINGE
 * (quem o forja apenas perde a escrita); quem concede leitura do tenant é
 * `resolveFlowSupport`, que confere assinatura e banco.
 */

export const SUPPORT_COOKIE = "lf_support";

/** Métodos que não alteram nada. */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Trava do middleware: com o cookie de suporte, qualquer escrita é recusada
 * (exceto sair do modo suporte e o próprio login/logout).
 */
export function supportWriteBlocked(input: {
  hasSupportCookie: boolean;
  method: string;
  pathname: string;
}): boolean {
  if (!input.hasSupportCookie || SAFE_METHODS.has(input.method)) return false;
  if (input.pathname === "/api/saas/suporte/sair") return false;
  if (input.pathname.startsWith("/api/auth/")) return false;
  return true;
}
