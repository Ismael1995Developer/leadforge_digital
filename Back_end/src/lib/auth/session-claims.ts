/**
 * Reconferência periódica de um token de sessão contra o banco.
 *
 * O JWT congela, no login, `role`, `spaces`, `whatsappSpaces` e `tenantId` — e
 * `requireAdmin`, `getAllowedSpaceIds` e o guard do WhatsApp leem esses
 * valores do token. Sem reconferir, quem foi rebaixado ou perdeu um espaço
 * mantinha o acesso enquanto usasse o painel (a sessão se renova com o uso).
 *
 * A cada janela (`REVOCATION_CACHE_MS`, em `auth.ts`) este módulo relê o
 * usuário e:
 *  - devolve `null` (sessão descartada) se a conta foi desativada, apagada ou
 *    se o token é anterior a `sessionsValidFrom` (troca/reset de senha,
 *    "encerrar sessões");
 *  - substitui no token o papel e os espaços pelos DO BANCO — rebaixar ou
 *    remover um espaço vale na próxima conferência, sem exigir novo login.
 *
 * O prazo máximo para uma mudança de acesso valer é, portanto, a janela de
 * cache (1 minuto), e não "até a sessão expirar".
 */

import { prisma } from "@backend/lib/prisma";
import { tokenRevoked } from "@backend/lib/monitoramento/revocation";
import { adultDeclarationPending } from "./adult-gate";

export interface SessionToken {
  id?: unknown;
  iat?: unknown;
  checkedAt?: unknown;
  role?: unknown;
  spaces?: unknown;
  whatsappSpaces?: unknown;
  tenantId?: unknown;
  /** Feature-049: conta sem declaração de maioridade (relida do banco). */
  adultPending?: unknown;
  [key: string]: unknown;
}

/**
 * `null` = sessão revogada. Caso contrário, o MESMO token com as claims
 * atualizadas e `checkedAt` renovado.
 */
export async function revalidateSessionToken<T extends SessionToken>(
  token: T,
  nowMs: number,
): Promise<T | null> {
  const userId = typeof token.id === "string" ? token.id : undefined;
  if (!userId) return token;

  const record = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      active: true,
      sessionsValidFrom: true,
      role: true,
      spaces: true,
      whatsappSpaces: true,
      kind: true,
      adultDeclaredAt: true,
      tenantMemberships: {
        where: { active: true, tenant: { active: true } },
        orderBy: { createdAt: "asc" },
        take: 1,
        select: { tenantId: true },
      },
    },
  });
  if (
    !record ||
    tokenRevoked({
      issuedAtSeconds: typeof token.iat === "number" ? token.iat : undefined,
      sessionsValidFrom: record.sessionsValidFrom,
      active: record.active,
    })
  ) {
    return null;
  }

  token.role = record.role;
  token.spaces = record.spaces;
  token.whatsappSpaces = record.whatsappSpaces;
  // Feature-049: a pendência de maioridade segue o banco (completou → some).
  token.adultPending = adultDeclarationPending(record);
  // Só troca o tenant quando há vínculo ativo; sem vínculo (conta legada) o
  // token segue como está — nunca ganha um tenant que não tinha.
  const membership = record.tenantMemberships[0];
  if (membership) token.tenantId = membership.tenantId;
  token.checkedAt = nowMs;
  return token;
}
