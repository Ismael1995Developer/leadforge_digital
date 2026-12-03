/**
 * A5.6 — `syncedAt` como REVISÃO do estado comercial, não como horário do
 * envio.
 *
 * Antes, `syncedAt` era o relógio de quando o job começou. Dois jobs
 * concorrentes liam o estado em instantes diferentes do que o relógio dizia:
 * o que começou antes mas leu depois (estado mais novo) recebia o carimbo mais
 * velho e era descartado pelo LegisPro, que ficava com o estado antigo.
 *
 * Agora:
 *  - o cálculo do estado e a numeração da revisão acontecem juntos, sob uma
 *    trava por organização (`pg_advisory_xact_lock`): a ordem das revisões é a
 *    ordem das leituras;
 *  - a revisão só AVANÇA quando o estado efetivo muda (hash canônico);
 *    reenviar o mesmo estado reaproveita a revisão (reenvio não é novidade);
 *  - a revisão é estritamente crescente por organização (`max(agora, anterior + 1ms)`),
 *    então mudanças no mesmo milissegundo ainda se ordenam.
 * O LegisPro continua aceitando carimbo igual (idempotência) e descartando
 * mais antigo.
 */
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

/** Estado comercial efetivo enviado à ponte (sem owner, nome ou plano de boas-vindas). */
export interface CommercialState {
  modules: readonly string[];
  limits: object;
  mode: "normal" | "read_only";
  access: "active" | "awaiting_payment" | "suspended_refund" | null;
}

export function stateHash(state: CommercialState): string {
  const limits = Object.entries(
    state.limits as Record<string, number | undefined>,
  )
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  const canonical = JSON.stringify({
    modules: [...state.modules].sort(),
    limits,
    mode: state.mode,
    access: state.access,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/** Próxima revisão: nunca igual nem anterior à última gravada. */
export function nextRevision(now: Date, previous: Date | null): Date {
  if (!previous) return now;
  return new Date(Math.max(now.getTime(), previous.getTime() + 1));
}

export interface RevisionStore {
  /**
   * Roda `compute` (que lê o estado e devolve seu hash) e numera a revisão sob
   * a mesma trava da organização. O relógio (`clock`) é lido DENTRO da trava:
   * quem esperou na fila calcula com a hora de quando leu, não com a de quando
   * foi chamado. `compute` recebe a transação, para usar uma conexão só.
   */
  withRevision<T>(
    organizationId: string,
    clock: () => Date,
    compute: (
      tx: Prisma.TransactionClient,
      now: Date,
    ) => Promise<{ hash: string; value: T }>,
  ): Promise<{ revisionAt: Date; value: T }>;
}

export function prismaRevisionStore(db: PrismaClient): RevisionStore {
  return {
    async withRevision(organizationId, clock, compute) {
      return db.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"legispro:sync-revision"}), hashtext(${organizationId}))`;
          const now = clock();
          const { hash, value } = await compute(tx, now);
          const row = await tx.saasLegisproSyncRevision.findUnique({
            where: { organizationId },
          });
          if (row && row.stateHash === hash) {
            return { revisionAt: row.revisionAt, value };
          }
          const revisionAt = nextRevision(now, row?.revisionAt ?? null);
          await tx.saasLegisproSyncRevision.upsert({
            where: { organizationId },
            create: { organizationId, stateHash: hash, revisionAt },
            update: { stateHash: hash, revisionAt },
          });
          return { revisionAt, value };
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
    },
  };
}
