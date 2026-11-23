/**
 * Completar o cadastro de quem já tinha conta (Feature-049, ECA Digital).
 *
 * - Data válida de 18+ e declaração: grava data, momento e versão. Repetir
 *   não muda nada (a primeira declaração vale).
 * - Data de menor de 18: a conta é BLOQUEADA (desativada, sessões
 *   revogadas), a data fica gravada para não ser trocada por outra tentativa,
 *   e o titular da organização é avisado. Nada é apagado (decisão do dono,
 *   2026-11-23).
 * - Data já gravada não é trocada pelo próprio usuário: correção só pelo
 *   suporte, com trilha.
 *
 * O aviso ao titular é efeito colateral: falha é engolida e não desfaz o
 * bloqueio.
 */

import { prisma } from "@backend/lib/prisma";
import { createNotificationsIdempotent } from "@backend/lib/notificacoes/repository";
import { SAAS_SPACE } from "@backend/lib/spaces/config";
import {
  birthDateToDbValue,
  checkBirthDate,
  parseBirthDate,
  UNDERAGE_MESSAGE,
} from "@backend/lib/saas-signup/age";
import { ADULT_DECLARATION_VERSION } from "@backend/lib/saas-signup/terms";
import { adultDeclarationPending } from "./adult-gate";

export type AdultCompletionResult =
  | { outcome: "declared" }
  | { outcome: "already_declared" }
  | { outcome: "blocked"; message: string }
  | { outcome: "invalid"; message: string }
  | { outcome: "conflict"; message: string };

const DATE_LOCKED_MESSAGE =
  "A data de nascimento já está registrada. Para corrigir, fale com o suporte.";

function sameDay(a: Date, b: Date): boolean {
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
}

export async function completeAdultDeclaration(input: {
  userId: string;
  birthDate: unknown;
  now: Date;
}): Promise<AdultCompletionResult> {
  const check = checkBirthDate(input.birthDate, input.now);
  if (!check.ok && check.problem !== "underage") {
    return { outcome: "invalid", message: check.message };
  }

  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: {
      id: true,
      name: true,
      kind: true,
      active: true,
      birthDate: true,
      adultDeclaredAt: true,
    },
  });
  if (!user || !user.active || user.kind !== "HUMAN") {
    return { outcome: "invalid", message: "Conta indisponível." };
  }
  if (user.adultDeclaredAt) return { outcome: "already_declared" };

  if (!check.ok) {
    // Só a idade falhou: a data é real (as outras falhas já voltaram acima).
    const minorBirth = parseBirthDate(input.birthDate);
    if (!minorBirth) return { outcome: "invalid", message: check.message };
    // Menor de 18: bloqueia sem apagar. A condição no `where` torna a
    // operação de uma vez só (dois envios simultâneos não avisam duas vezes).
    const blocked = await prisma.user.updateMany({
      where: { id: user.id, adultDeclaredAt: null, active: true },
      data: {
        active: false,
        sessionsValidFrom: input.now,
        birthDate: user.birthDate ?? birthDateToDbValue(minorBirth),
      },
    });
    if (blocked.count === 1) await notifyOwners(user, input.now);
    return { outcome: "blocked", message: UNDERAGE_MESSAGE };
  }

  const birthDate = birthDateToDbValue(check.birthDate);
  if (user.birthDate && !sameDay(user.birthDate, birthDate)) {
    return { outcome: "conflict", message: DATE_LOCKED_MESSAGE };
  }
  const saved = await prisma.user.updateMany({
    where: { id: user.id, adultDeclaredAt: null },
    data: {
      birthDate,
      adultDeclaredAt: input.now,
      adultDeclarationVersion: ADULT_DECLARATION_VERSION,
    },
  });
  return saved.count === 1
    ? { outcome: "declared" }
    : { outcome: "already_declared" };
}

/**
 * Avisa quem administra a conta: titulares (`owner`) dos tenants em que a
 * pessoa está. Sem titular (equipe da agência), avisa os Master. Sem data de
 * nascimento na mensagem (minimização).
 */
async function notifyOwners(
  user: { id: string; name: string },
  now: Date,
): Promise<void> {
  try {
    const memberships = await prisma.tenantMembership.findMany({
      where: { userId: user.id },
      select: { tenantId: true },
    });
    const tenantIds = memberships.map((m) => m.tenantId);
    const owners = tenantIds.length
      ? await prisma.tenantMembership.findMany({
          where: {
            tenantId: { in: tenantIds },
            role: "owner",
            active: true,
            userId: { not: user.id },
          },
          select: { userId: true, tenantId: true },
        })
      : [];
    const recipients = owners.length
      ? owners
      : (
          await prisma.user.findMany({
            where: { isMasterAdmin: true, active: true, id: { not: user.id } },
            select: { id: true },
          })
        ).map((u) => ({ userId: u.id, tenantId: "leadforge" }));

    await createNotificationsIdempotent(
      prisma,
      recipients.map((r) => ({
        tenantId: r.tenantId,
        space: SAAS_SPACE,
        userId: r.userId,
        type: "account.blocked_underage",
        title: "Conta da equipe bloqueada",
        message: `A conta de ${user.name} foi bloqueada: a pessoa informou ter menos de 18 anos. Os dados foram preservados.`,
        entityType: "user",
        entityId: user.id,
        dedupKey: `account.blocked_underage:${user.id}:${r.userId}`,
        createdAt: now,
      })),
    );
  } catch {
    // Efeito colateral: o bloqueio já foi gravado e não é desfeito.
  }
}

/** Para a tela de completar: a pessoa ainda precisa declarar? */
export async function loadAdultDeclarationPending(
  userId: string,
): Promise<boolean | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { kind: true, adultDeclaredAt: true, active: true },
  });
  if (!user || !user.active) return null;
  return adultDeclarationPending(user);
}
