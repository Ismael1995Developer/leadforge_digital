/**
 * Quem pode contratar: o titular da organização SaaS (Feature-015.4).
 *
 * A organização sai do servidor (vínculo gravado no cadastro Free), nunca do
 * corpo da requisição. Conta interna da agência, agente de IA e Master não
 * contratam em nome do cliente. Nada aqui lê `Invoice`, `Payment` ou `Client`.
 */

import { prisma } from "@backend/lib/prisma";
import { organizationIdForUser } from "../client-hub/access";
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";

export type HolderErrorCode =
  | "NOT_HOLDER"
  | "ACCOUNT_BLOCKED"
  | "EMAIL_NOT_VERIFIED"
  | "TWO_FACTOR_REQUIRED"
  | "RATE_LIMITED";

const STATUS: Record<HolderErrorCode, number> = {
  NOT_HOLDER: 403,
  ACCOUNT_BLOCKED: 403,
  EMAIL_NOT_VERIFIED: 403,
  TWO_FACTOR_REQUIRED: 403,
  RATE_LIMITED: 429,
};

export class HolderError extends Error {
  readonly code: HolderErrorCode;
  readonly status: number;
  /** Bug-030: segundos até liberar de novo (vira `Retry-After` no 429). */
  readonly retryAfterSeconds?: number;
  constructor(
    code: HolderErrorCode,
    message: string,
    options: { retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = "HolderError";
    this.code = code;
    this.status = STATUS[code];
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export interface Holder {
  userId: string;
  organizationId: string;
  organizationName: string;
  scope: AuthorizedOrganizationScope;
}

export async function resolveHolder(
  userId: string,
  options: { requireTwoFactor: boolean },
): Promise<Holder> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      active: true,
      kind: true,
      isMasterAdmin: true,
      emailVerifiedAt: true,
      twoFactorEnabled: true,
    },
  });
  if (!user?.active || user.kind !== "HUMAN") {
    throw new HolderError("NOT_HOLDER", "Acesso negado.");
  }
  if (user.isMasterAdmin) {
    throw new HolderError(
      "ACCOUNT_BLOCKED",
      "O Master não contrata em nome do cliente.",
    );
  }
  if (!user.emailVerifiedAt) {
    throw new HolderError(
      "EMAIL_NOT_VERIFIED",
      "Confirme o e-mail para continuar.",
    );
  }
  if (options.requireTwoFactor && !user.twoFactorEnabled) {
    throw new HolderError(
      "TWO_FACTOR_REQUIRED",
      "Ative a verificação em duas etapas para contratar.",
    );
  }
  const organization = await organizationIdForUser(userId);
  if (!organization) {
    throw new HolderError("NOT_HOLDER", "Acesso negado.");
  }
  return {
    userId,
    organizationId: organization.id,
    organizationName: organization.name,
    scope: AuthorizedOrganizationScope.fromLoadedRow({ id: organization.id }),
  };
}
