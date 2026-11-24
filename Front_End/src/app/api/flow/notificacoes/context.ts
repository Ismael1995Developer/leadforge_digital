import { ForbiddenError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { organizationIdOfTenant } from "@backend/lib/saas-support/repository";

/**
 * Organização e pessoa da SESSÃO (Feature-053.3). Nunca vêm do corpo nem da
 * URL: é o que impede ler ou mudar a notificação de outra organização. A
 * agência (sem organização SaaS) recebe 403.
 */
export async function notificationContext(auth: {
  kind: string;
  user: { id: string };
  scope?: { tenantId: string };
}) {
  if (auth.kind !== "tenant" || !auth.scope) {
    throw new ForbiddenError("Esta área é do cliente SaaS.");
  }
  const organizationId = await organizationIdOfTenant(
    prisma,
    auth.scope.tenantId,
  );
  if (!organizationId) throw new ForbiddenError("Conta indisponível.");
  return { organizationId, subjectKey: `lf:${auth.user.id}` };
}
