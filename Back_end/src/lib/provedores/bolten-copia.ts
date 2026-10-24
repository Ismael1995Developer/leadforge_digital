/**
 * Cópia da fila LEGADA do Bolten para a fila genérica (5B.1.1):
 * `BoltenProjectAction` → `ProviderOperation`. A tabela antiga NUNCA é
 * alterada nem apagada — ela continua sendo a fila do Bolten até o cutover
 * (`BOLTEN_QUEUE=framework`) e depois vira histórico.
 *
 * Mapeamento (ver `bolten-legado.ts`): DEACTIVATE_PROJECT → SUSPEND,
 * REACTIVATE_PROJECT → REACTIVATE, PROJECT_CHANGED → BINDING_CHANGED,
 * `executionMode` MANUAL, `dedupKey` BOLTEN:<clientId>:<sequence> — o MESMO
 * formato que o planner genérico usa, então a sequence continua contínua
 * depois do cutover e a cópia nunca colide com operação nova.
 *
 * Idempotente por `dedupKey`:
 *  - não existe → cria (status, datas e motivo copiados);
 *  - existe e é a mesma ação (cliente, sequence, tipo, conta, pedido) →
 *    acompanha a legada SÓ para a frente (PENDING → APPLIED/CANCELLED);
 *  - existe e é OUTRA ação, ou já resolvida de outro jeito → CONFLITO
 *    registrado no relatório e nada é gravado (nunca sobrescreve).
 * Pendência copiada que bateria em outra pendência do cliente ou da conta
 * (índices únicos parciais) também vira conflito — o banco nunca é
 * desafiado e nenhum erro de unicidade é engolido.
 *
 * Locks, por cliente: o da fila legada (`acquireBoltenClientLock`) e depois o
 * do cliente+provider (`acquireProviderClientLock`) — a mesma ordem da sync
 * legada e do planner, então cópia, sync e confirmação nunca se cruzam.
 * Dry-run = mesmo cálculo, sem nenhuma escrita.
 */

import type {
  BoltenProjectAction,
  Prisma,
  ProviderOperation,
} from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { acquireBoltenClientLock } from "@backend/lib/bolten-acoes/repository";
import {
  BOLTEN_PLATFORM,
  boltenCancelReasonToProvider,
  boltenDedupKey,
  boltenKindToProvider,
  boltenLegacyAppliedOperations,
} from "./bolten-legado";
import { listProviderOffPeriods } from "./off-periods";
import { acquireProviderClientLock } from "./repository";
import { buildProviderOffPeriods } from "./status";

export type BoltenCopyConflictReason =
  /** A chave já é de OUTRA operação (outro tipo, conta, cliente ou pedido). */
  | "DEDUP_COLLISION"
  /** A cópia já está resolvida de outro jeito que a legada. */
  | "TERMINAL_DIVERGENCE"
  /** Copiar a pendência criaria duas pendências do cliente ou da conta. */
  | "PENDING_CONFLICT";

export interface BoltenCopyConflict {
  clientId: string;
  sequence: number;
  legacyId: string;
  reason: BoltenCopyConflictReason;
}

export interface BoltenCopyReport {
  dryRun: boolean;
  clients: number;
  legacy: number;
  created: number;
  updated: number;
  unchanged: number;
  conflicts: BoltenCopyConflict[];
}

const emptyReport = (dryRun: boolean): BoltenCopyReport => ({
  dryRun,
  clients: 0,
  legacy: 0,
  created: 0,
  updated: 0,
  unchanged: 0,
  conflicts: [],
});

/** A linha da fila genérica que a ação legada vira. */
export function boltenCopyData(
  row: BoltenProjectAction,
): Prisma.ProviderOperationUncheckedCreateInput {
  return {
    tenantId: row.tenantId,
    space: row.space,
    clientId: row.clientId,
    dealId: row.dealId,
    platform: BOLTEN_PLATFORM,
    integrationId: row.integrationId,
    externalRef: row.externalProjectId,
    kind: boltenKindToProvider(row.action),
    executionMode: "MANUAL",
    status: row.status,
    sequence: row.sequence,
    requestedAt: row.requestedAt,
    reason: row.reason,
    dedupKey: boltenDedupKey(row.clientId, row.sequence),
    appliedAt: row.appliedAt,
    confirmedAt: row.confirmedAt,
    confirmedById: row.confirmedById,
    cancelledAt: row.cancelledAt,
    cancelReason: boltenCancelReasonToProvider(row.cancelReason),
    note: row.note,
    // Mesma ordem de desempate do estado aplicado (confirmedAt, createdAt).
    createdAt: row.createdAt,
  };
}

const sameTime = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

/** A cópia existente é a MESMA ação legada? (campos que nunca mudam) */
function sameAction(
  copy: ProviderOperation,
  data: Prisma.ProviderOperationUncheckedCreateInput,
): boolean {
  return (
    copy.space === data.space &&
    copy.clientId === data.clientId &&
    copy.platform === data.platform &&
    copy.sequence === data.sequence &&
    copy.kind === data.kind &&
    copy.externalRef === data.externalRef &&
    sameTime(copy.requestedAt, data.requestedAt as Date)
  );
}

/** Campos que acompanham a legada (só para a frente). */
function mutableDiff(
  copy: ProviderOperation,
  data: Prisma.ProviderOperationUncheckedCreateInput,
): Prisma.ProviderOperationUncheckedUpdateInput | null {
  const patch: Prisma.ProviderOperationUncheckedUpdateInput = {};
  if (copy.status !== data.status) patch.status = data.status;
  if (!sameTime(copy.appliedAt, (data.appliedAt as Date | null) ?? null)) {
    patch.appliedAt = data.appliedAt;
  }
  if (!sameTime(copy.confirmedAt, (data.confirmedAt as Date | null) ?? null)) {
    patch.confirmedAt = data.confirmedAt;
  }
  if (copy.confirmedById !== (data.confirmedById ?? null)) {
    patch.confirmedById = data.confirmedById;
  }
  if (!sameTime(copy.cancelledAt, (data.cancelledAt as Date | null) ?? null)) {
    patch.cancelledAt = data.cancelledAt;
  }
  if (copy.cancelReason !== (data.cancelReason ?? null)) {
    patch.cancelReason = data.cancelReason;
  }
  if (copy.note !== (data.note ?? null)) patch.note = data.note;
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * Copia as ações legadas de UM cliente, sob os locks dele. Chamar dentro de
 * uma transação (a do planner no cutover, ou a da cópia em lote).
 */
export async function copyBoltenClientActions(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; space: string; clientId: string },
  options: { dryRun?: boolean } = {},
): Promise<BoltenCopyReport> {
  const dryRun = options.dryRun === true;
  const report = { ...emptyReport(dryRun), clients: 1 };
  await acquireBoltenClientLock(tx, scope);
  await acquireProviderClientLock(tx, { ...scope, platform: BOLTEN_PLATFORM });

  const legacy = await tx.boltenProjectAction.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
    },
    orderBy: { sequence: "asc" },
  });
  report.legacy = legacy.length;
  // Cópias PENDING que esta rodada resolve (ou resolveria, no dry-run): não
  // ocupam mais o lugar da pendência nova.
  const resolvedIds = new Set<string>();
  for (const row of legacy) {
    const data = boltenCopyData(row);
    const conflict = (reason: BoltenCopyConflictReason) =>
      report.conflicts.push({
        clientId: row.clientId,
        sequence: row.sequence,
        legacyId: row.id,
        reason,
      });
    const existing = await tx.providerOperation.findUnique({
      where: {
        tenantId_dedupKey: { tenantId: row.tenantId, dedupKey: data.dedupKey },
      },
    });

    if (!existing) {
      if (row.status === "PENDING") {
        const occupied = await tx.providerOperation.findFirst({
          where: {
            tenantId: row.tenantId,
            space: row.space,
            platform: BOLTEN_PLATFORM,
            status: "PENDING",
            id: { notIn: [...resolvedIds] },
            OR: [
              { clientId: row.clientId },
              { externalRef: row.externalProjectId },
            ],
          },
          select: { id: true },
        });
        if (occupied) {
          conflict("PENDING_CONFLICT");
          continue;
        }
      }
      if (!dryRun) await tx.providerOperation.create({ data });
      report.created += 1;
      continue;
    }

    if (!sameAction(existing, data)) {
      conflict("DEDUP_COLLISION");
      continue;
    }
    const patch = mutableDiff(existing, data);
    if (!patch) {
      report.unchanged += 1;
      continue;
    }
    // Só para a frente: uma cópia resolvida nunca é reescrita.
    if (existing.status !== "PENDING") {
      conflict("TERMINAL_DIVERGENCE");
      continue;
    }
    if (!dryRun) {
      const done = await tx.providerOperation.updateMany({
        where: { id: existing.id, status: "PENDING" },
        data: patch,
      });
      if (done.count !== 1) {
        conflict("TERMINAL_DIVERGENCE");
        continue;
      }
    }
    if (row.status !== "PENDING") resolvedIds.add(existing.id);
    report.updated += 1;
  }
  return report;
}

function merge(into: BoltenCopyReport, part: BoltenCopyReport): void {
  into.clients += part.clients;
  into.legacy += part.legacy;
  into.created += part.created;
  into.updated += part.updated;
  into.unchanged += part.unchanged;
  into.conflicts.push(...part.conflicts);
}

/**
 * Cópia em lote de um tenant+espaço, cliente a cliente (uma transação cada:
 * um conflito ou erro num cliente não segura os outros). Dry-run por padrão
 * no script; aqui é explícito.
 */
export async function copyBoltenActions(input: {
  tenantId: string;
  space: string;
  dryRun: boolean;
}): Promise<BoltenCopyReport> {
  const report = emptyReport(input.dryRun);
  const clients = await prisma.boltenProjectAction.findMany({
    where: { tenantId: input.tenantId, space: input.space },
    distinct: ["clientId"],
    select: { clientId: true },
    orderBy: { clientId: "asc" },
  });
  for (const { clientId } of clients) {
    const part = await prisma.$transaction(
      (tx) =>
        copyBoltenClientActions(
          tx,
          { tenantId: input.tenantId, space: input.space, clientId },
          { dryRun: input.dryRun },
        ),
      { timeout: 20_000, maxWait: 10_000 },
    );
    merge(report, part);
  }
  return report;
}

// ---------------------------------------------------------------------------
// Relatório de paridade (somente leitura)
// ---------------------------------------------------------------------------

export interface BoltenParityReport {
  legacy: number;
  copies: number;
  /** Ação legada ainda sem cópia. */
  missing: { clientId: string; sequence: number; legacyId: string }[];
  /** Cópia que difere da legada (campos listados). */
  mismatched: { clientId: string; sequence: number; fields: string[] }[];
  /** Operação BOLTEN da fila genérica sem ação legada (nasceu no framework). */
  native: { clientId: string; sequence: number; operationId: string }[];
  pending: { legacy: number; framework: number };
  /** Clientes cujos dias OFF (união deduplicada) diferem dos da fila legada. */
  offPeriodsDivergent: string[];
}

/**
 * Paridade entre a fila legada e as cópias. SOMENTE LEITURA. Sem operação
 * nativa (antes do cutover), tudo tem de bater: `missing`, `mismatched`,
 * `native` e `offPeriodsDivergent` vazios.
 */
export async function buildBoltenParityReport(scope: {
  tenantId: string;
  space: string;
}): Promise<BoltenParityReport> {
  const [legacy, copies] = await Promise.all([
    prisma.boltenProjectAction.findMany({ where: scope }),
    prisma.providerOperation.findMany({
      where: { ...scope, platform: BOLTEN_PLATFORM },
    }),
  ]);
  const copyByKey = new Map(copies.map((op) => [op.dedupKey, op]));
  const legacyKeys = new Set<string>();
  const report: BoltenParityReport = {
    legacy: legacy.length,
    copies: copies.length,
    missing: [],
    mismatched: [],
    native: [],
    pending: {
      legacy: legacy.filter((row) => row.status === "PENDING").length,
      framework: copies.filter((op) => op.status === "PENDING").length,
    },
    offPeriodsDivergent: [],
  };
  for (const row of legacy) {
    const data = boltenCopyData(row);
    legacyKeys.add(data.dedupKey);
    const copy = copyByKey.get(data.dedupKey);
    if (!copy) {
      report.missing.push({
        clientId: row.clientId,
        sequence: row.sequence,
        legacyId: row.id,
      });
      continue;
    }
    const fields: string[] = [];
    if (!sameAction(copy, data)) fields.push("action");
    const patch = mutableDiff(copy, data);
    if (patch) fields.push(...Object.keys(patch));
    if (fields.length > 0) {
      report.mismatched.push({
        clientId: row.clientId,
        sequence: row.sequence,
        fields,
      });
    }
  }
  for (const op of copies) {
    if (!legacyKeys.has(op.dedupKey)) {
      report.native.push({
        clientId: op.clientId,
        sequence: op.sequence,
        operationId: op.id,
      });
    }
  }
  const clientIds = [
    ...new Set([...legacy, ...copies].map((row) => row.clientId)),
  ];
  for (const clientId of clientIds) {
    const legacyApplied = await boltenLegacyAppliedOperations(prisma, {
      ...scope,
      clientId,
    });
    const union = await listProviderOffPeriods(
      { ...scope, clientId },
      BOLTEN_PLATFORM,
    );
    const legacyOnly = buildProviderOffPeriods(legacyApplied);
    if (JSON.stringify(union) !== JSON.stringify(legacyOnly)) {
      report.offPeriodsDivergent.push(clientId);
    }
  }
  return report;
}
