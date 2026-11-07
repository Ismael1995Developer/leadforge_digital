/**
 * Transação interativa do SaaS (Feature-015, correção B1).
 *
 * Problema reproduzido (Prisma 5.22, engine padrão): numa
 * `$transaction(async tx => …)` uma violação de gatilho DEFERIDO só aparece no
 * COMMIT, e o cliente devolve o resultado do callback como se tivesse dado
 * certo — a transação é desfeita, sem erro e sem log. Lote (`$transaction([…])`)
 * e comando isolado rejeitam normalmente.
 *
 * Correção: o último comando SQL da transação é `SET CONSTRAINTS ALL IMMEDIATE`.
 * Isso força o Postgres a conferir as restrições deferidas DENTRO do callback,
 * onde o erro é levantado, propagado ao chamador e faz o rollback. Nenhum
 * resultado de sucesso sai de uma transação que o banco rejeitaria.
 *
 * - Todo código de `saas-billing` e `saas-signup` abre transação interativa
 *   por aqui (o teste de arquitetura `transaction.arch.test.ts` garante).
 * - Quem já recebe um `tx` não abre outra: `Prisma.TransactionClient` não tem
 *   `$transaction`, então aninhar nem compila.
 * - `isolationLevel`, `timeout` e `maxWait` passam adiante sem mudança.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

export type SaasTransactionOptions = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};

export async function saasTransaction<T>(
  db: Pick<PrismaClient, "$transaction">,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: SaasTransactionOptions,
): Promise<T> {
  return db.$transaction(async (tx) => {
    const result = await fn(tx);
    // Último SQL: confere as restrições deferidas aqui, antes de devolver.
    await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    return result;
  }, options);
}
