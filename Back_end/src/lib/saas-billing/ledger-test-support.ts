/**
 * Apoio EXCLUSIVO de testes de integração do livro financeiro SaaS. Nunca
 * importar em código de produção.
 *
 * O livro (assinaturas, cobranças, eventos, tentativas, webhooks, conciliação)
 * não aceita DELETE nem TRUNCATE em nenhuma sessão. A limpeza dos testes usa
 * `session_replication_role = replica` (exige superusuário) dentro de uma
 * transação, e só depois de `requireTestDatabaseUrl()` confirmar que o banco é
 * descartável (`_test`/`_ci`). Em banco operacional isso não roda.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

type Db = PrismaClient | Prisma.TransactionClient;

export async function enableLedgerCleanup(
  tx: Prisma.TransactionClient,
): Promise<void> {
  requireTestDatabaseUrl();
  // Catálogo (ainda usa o desvio de manutenção) e livro (replica).
  await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
  await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
}

/**
 * Deixa a cobrança com uma tentativa aprovada (evidência de pagamento). Os
 * testes que confirmam pagamento sem passar pelo provedor falso usam isto.
 */
export async function approvePayment(
  db: Db,
  chargeId: string,
): Promise<string | null> {
  const charge = await db.saasCharge.findUniqueOrThrow({
    where: { id: chargeId },
  });
  const approved = await db.saasPaymentAttempt.findFirst({
    where: { chargeId, status: "approved" },
  });
  if (approved) return approved.id;
  // Cobrança já fechada (void/expired): o banco não aceita tentativa nova, e o
  // código recusa o pagamento antes de olhar a evidência.
  if (charge.status !== "open") return null;
  const inFlight = await db.saasPaymentAttempt.findFirst({
    where: { chargeId, status: { in: ["initiated", "pending"] } },
  });
  const attemptId =
    inFlight?.id ??
    (
      await db.saasPaymentAttempt.create({
        data: {
          chargeId,
          subscriptionId: charge.subscriptionId,
          organizationId: charge.organizationId,
          provider: "fake",
          idempotencyKey: `test-approve:${chargeId}`,
          amountCents: charge.amountCents,
          currency: charge.currency,
        },
      })
    ).id;
  await db.saasPaymentAttempt.update({
    where: { id: attemptId },
    data: {
      status: "approved",
      externalId: inFlight?.externalId ?? `ext-test-${chargeId}`,
    },
  });
  return attemptId;
}

/**
 * Master admin humano, ativo e com 2FA: o único autor aceito para reintegrar e
 * para liberar versão de oferta.
 */
export async function createTestMasterAdmin(
  db: Db,
  suffix: string,
  options: {
    twoFactor?: boolean;
    kind?: "HUMAN" | "AI";
    active?: boolean;
  } = {},
): Promise<string> {
  requireTestDatabaseUrl();
  const user = await db.user.create({
    data: {
      email: `f15-admin-${suffix}-${Date.now()}@example.test`,
      password: "!sem-login",
      name: "Teste Master",
      isMasterAdmin: true,
      twoFactorEnabled: options.twoFactor ?? true,
      kind: options.kind ?? "HUMAN",
      active: options.active ?? true,
    },
  });
  return user.id;
}

/**
 * Desliga os gatilhos na transação, para um teste simular um estado que só
 * existirá depois de uma troca de versão. Exige superusuário e banco `_test`.
 */
export async function disableTriggersForTest(
  tx: Prisma.TransactionClient,
): Promise<void> {
  requireTestDatabaseUrl();
  await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
}
