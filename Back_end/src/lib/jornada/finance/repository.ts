/**
 * Repositório da base financeira da Jornada (Fase 9.3B) — custo/hora interno
 * (LaborCostRate) e valor faturável/hora (BillableRate), ambos VERSIONADOS
 * por vigência. Nunca gera Invoice, nunca calcula remuneração/faturamento
 * sozinho — só guarda a taxa e resolve qual valia em cada instante.
 *
 * Mudar uma taxa NUNCA edita a linha vigente: fecha `effectiveTo` da que
 * estava aberta e insere uma nova, numa transação protegida por
 * `pg_advisory_xact_lock` (mesmo padrão de `acquireTaskStatusLock` em
 * lib/tarefas/repository.ts e `consumeTelegramLinkCode` em
 * lib/telegram/link.ts) — serializa duas chamadas concorrentes pro MESMO
 * escopo. Um índice único parcial no banco (ver migration
 * 20260821100000_jornada_finance_base) é a segunda camada de defesa: garante
 * que nunca existe mais de 1 vigência aberta por escopo mesmo se o lock for
 * pulado por engano no futuro.
 *
 * Hardening (2ª rodada): a checagem de sobreposição busca TODAS as vigências
 * (abertas ou já encerradas) do escopo que intersectam o novo intervalo — não
 * só "a mais recente" — e classifica explicitamente qual é a única
 * intersecção LEGÍTIMA (a vigência aberta atual, sendo fechada pela troca
 * normal); qualquer outra é sobreposição real e é rejeitada. Não depende de
 * o histórico já estar contíguo/sem gaps pra estar correta.
 *
 * Auditoria: mudança de taxa NORMAL vira `logInfo` (console/arquivo, nunca
 * persistida em `TechnicalLogEvent` — não é uma anomalia que peça
 * investigação, é operação autorizada de rotina). O histórico financeiro de
 * verdade são as próprias linhas versionadas (`createdById`/`createdAt`/
 * `effectiveFrom`/`effectiveTo`), nunca o log técnico.
 */

import { prisma } from "@backend/lib/prisma";
import type {
  Prisma,
  BillableRateScope,
  LaborCostRate,
  BillableRate,
} from "@prisma/client";
import { ConflictError, NotFoundError } from "@backend/lib/api";
import { logInfo } from "@backend/lib/observability/logger";
import type {
  LaborCostRateDTO,
  BillableRateDTO,
  BillableRateResolution,
} from "./types";
import type { SetLaborCostRateInput, SetBillableRateInput } from "./validation";

// Mesmo hardcode de `lib/jornada/repository.ts`/`weeklyTarget.ts` — todo o
// módulo Jornada usa este tenant fixo hoje (multi-tenant real é infra
// aspiracional, ver CLAUDE.md). Consistência com o resto da Jornada > usar
// getCurrentTenantId() só aqui.
const TENANT_ID = "leadforge";

function toLaborCostRateDTO(row: LaborCostRate): LaborCostRateDTO {
  return {
    id: row.id,
    tenantId: row.tenantId,
    space: row.space,
    userId: row.userId,
    costCentsPerHour: row.costCentsPerHour,
    overtimeMultiplierBasisPoints: row.overtimeMultiplierBasisPoints,
    effectiveFrom: row.effectiveFrom.toISOString(),
    effectiveTo: row.effectiveTo ? row.effectiveTo.toISOString() : null,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
  };
}

function toBillableRateDTO(row: BillableRate): BillableRateDTO {
  return {
    id: row.id,
    tenantId: row.tenantId,
    space: row.space,
    scope: row.scope,
    taskId: row.taskId,
    projectPlanId: row.projectPlanId,
    contractId: row.contractId,
    clientId: row.clientId,
    userId: row.userId,
    billableCentsPerHour: row.billableCentsPerHour,
    effectiveFrom: row.effectiveFrom.toISOString(),
    effectiveTo: row.effectiveTo ? row.effectiveTo.toISOString() : null,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Vigência ativa EM `at`: começou (`effectiveFrom <= at`) e ainda não
 *  encerrou (`effectiveTo` nulo ou depois de `at`). Regra única, reusada por
 *  toda resolução (aqui e no relatório financeiro, `./report.ts`). */
export function isRateActiveAt(
  rate: { effectiveFrom: Date; effectiveTo: Date | null },
  at: Date,
): boolean {
  return (
    rate.effectiveFrom <= at &&
    (rate.effectiveTo == null || rate.effectiveTo > at)
  );
}

async function acquireLaborRateLock(
  tx: Prisma.TransactionClient,
  space: string,
  userId: string,
): Promise<void> {
  const key = `labor-cost-rate:${TENANT_ID}:${space}:${userId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

async function acquireBillableRateLock(
  tx: Prisma.TransactionClient,
  space: string,
  scope: BillableRateScope,
  scopeId: string,
): Promise<void> {
  const key = `billable-rate:${TENANT_ID}:${space}:${scope}:${scopeId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * Define o custo/hora vigente de um colaborador a partir de `effectiveFrom`
 * — fecha a vigência aberta anterior (se houver) exatamente nessa data e
 * insere a nova, em transação com lock. Rejeita (`ConflictError`) se
 * `effectiveFrom` sobrepuser uma vigência existente (aberta ou já
 * encerrada) — nunca sobrescreve nem "edita" um período passado.
 */
export async function setLaborCostRate(
  input: SetLaborCostRateInput & { space: string },
  actorId?: string,
): Promise<LaborCostRateDTO> {
  const { space, userId, costCentsPerHour, effectiveFrom } = input;
  const overtimeMultiplierBasisPoints =
    input.overtimeMultiplierBasisPoints ?? null;

  return prisma.$transaction(async (tx) => {
    await acquireLaborRateLock(tx, space, userId);

    // Sob lock: TODAS as vigências (abertas ou já encerradas) que
    // intersectam [effectiveFrom, +∞) — a nova nasce sempre aberta.
    const candidates = await tx.laborCostRate.findMany({
      where: {
        tenantId: TENANT_ID,
        space,
        userId,
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveFrom } }],
      },
    });

    // A ÚNICA intersecção legítima é a vigência ABERTA atual, quando a nova
    // data vem estritamente depois do início dela — é o fluxo normal de
    // "mudar a taxa" (fecha a antiga, abre a nova). Qualquer outra candidata
    // — encerrada cujo effectiveTo cai depois de effectiveFrom, ou aberta
    // com effectiveFrom >= a da nova — é sobreposição real.
    const legitimatePredecessor = candidates.find(
      (r) => r.effectiveTo == null && r.effectiveFrom < effectiveFrom,
    );
    const genuineOverlaps = candidates.filter(
      (r) => r.id !== legitimatePredecessor?.id,
    );
    if (genuineOverlaps.length > 0) {
      throw new ConflictError(
        "Nova vigência de custo/hora sobrepõe um período já existente (aberto ou histórico) — ajuste a data de início.",
      );
    }
    if (legitimatePredecessor) {
      await tx.laborCostRate.update({
        where: { id: legitimatePredecessor.id },
        data: { effectiveTo: effectiveFrom },
      });
    }

    const created = await tx.laborCostRate.create({
      data: {
        tenantId: TENANT_ID,
        space,
        userId,
        costCentsPerHour,
        overtimeMultiplierBasisPoints,
        effectiveFrom,
        createdById: actorId ?? null,
      },
    });

    // Mudança NORMAL de taxa — logInfo (não persiste em TechnicalLogEvent).
    // Histórico de verdade é a própria linha versionada acima. Sem valor
    // monetário em texto livre — ver header deste arquivo.
    await logInfo({
      scope: "jornada-finance",
      action: "labor-cost-rate-changed",
      message: "Custo/hora interno de um colaborador foi alterado.",
      tenantId: TENANT_ID,
      space,
      userId: actorId,
      metadata: {
        rateId: created.id,
        targetUserId: userId,
        effectiveFrom: effectiveFrom.toISOString(),
        closedPreviousRateId: legitimatePredecessor?.id ?? null,
      },
    });

    return toLaborCostRateDTO(created);
  });
}

/** Vigência de custo/hora ativa de `userId` no instante `at` — null = sem
 *  taxa configurada (nunca inventa um valor). */
export async function resolveLaborCostRate(params: {
  space: string;
  userId: string;
  at: Date;
}): Promise<LaborCostRateDTO | null> {
  const row = await prisma.laborCostRate.findFirst({
    where: {
      tenantId: TENANT_ID,
      space: params.space,
      userId: params.userId,
      effectiveFrom: { lte: params.at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: params.at } }],
    },
    orderBy: { effectiveFrom: "desc" },
  });
  return row ? toLaborCostRateDTO(row) : null;
}

/**
 * Identidade do escopo, usada como chave do advisory lock. Em `SPACE` não há
 * FK: a identidade é o próprio espaço, então duas gravações concorrentes da
 * taxa padrão do mesmo espaço disputam o mesmo lock — que é o ponto.
 */
function billableScopeId(input: {
  scope: BillableRateScope;
  space: string;
  taskId?: string | null;
  projectPlanId?: string | null;
  contractId?: string | null;
  clientId?: string | null;
  userId?: string | null;
}): string {
  switch (input.scope) {
    case "TASK":
      return input.taskId as string;
    case "PROJECT":
      return input.projectPlanId as string;
    case "CONTRACT":
      return input.contractId as string;
    case "CLIENT":
      return input.clientId as string;
    case "USER_SPACE":
      return input.userId as string;
    case "SPACE":
      return input.space;
  }
}

function billableScopeWhere(
  space: string,
  scope: BillableRateScope,
  scopeId: string,
): Prisma.BillableRateWhereInput {
  const base = { tenantId: TENANT_ID, space, scope };
  switch (scope) {
    case "TASK":
      return { ...base, taskId: scopeId };
    case "PROJECT":
      return { ...base, projectPlanId: scopeId };
    case "CONTRACT":
      return { ...base, contractId: scopeId };
    case "CLIENT":
      return { ...base, clientId: scopeId };
    case "USER_SPACE":
      return { ...base, userId: scopeId };
    case "SPACE":
      // O escopo já está em `base` (tenantId + space). As FKs entram
      // EXPLICITAMENTE nulas: sem isso, uma taxa de CLIENT gravada no mesmo
      // espaço seria candidata aqui e a taxa "padrão do espaço" passaria a
      // depender de qual linha o banco devolvesse primeiro.
      return {
        ...base,
        taskId: null,
        projectPlanId: null,
        contractId: null,
        clientId: null,
        userId: null,
      };
  }
}

/**
 * Define o valor faturável/hora vigente de UM escopo (Task, Contract, Client
 * ou User+Space) — mesmo padrão transacional de `setLaborCostRate`: fecha a
 * vigência aberta e insere a nova, com lock por escopo.
 */
export async function setBillableRate(
  input: SetBillableRateInput & { space: string },
  actorId?: string,
): Promise<BillableRateDTO> {
  const { space, scope, billableCentsPerHour, effectiveFrom } = input;
  const scopeId = billableScopeId(input);

  return prisma.$transaction(async (tx) => {
    await acquireBillableRateLock(tx, space, scope, scopeId);

    // O projeto precisa ser DESTE tenant e espaço: nunca grava taxa de
    // projeto alheio (a FK sozinha só prova que o id existe).
    if (scope === "PROJECT") {
      const plan = await tx.projectPlan.findFirst({
        where: { id: scopeId, tenantId: TENANT_ID, space, deletedAt: null },
        select: { id: true },
      });
      if (!plan)
        throw new NotFoundError("Projeto não encontrado neste espaço.");
    }

    // Sob lock: TODAS as vigências (abertas ou já encerradas) do escopo que
    // intersectam [effectiveFrom, +∞) — mesma lógica de setLaborCostRate.
    const candidates = await tx.billableRate.findMany({
      where: {
        ...billableScopeWhere(space, scope, scopeId),
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveFrom } }],
      },
    });

    const legitimatePredecessor = candidates.find(
      (r) => r.effectiveTo == null && r.effectiveFrom < effectiveFrom,
    );
    const genuineOverlaps = candidates.filter(
      (r) => r.id !== legitimatePredecessor?.id,
    );
    if (genuineOverlaps.length > 0) {
      throw new ConflictError(
        "Nova vigência de valor faturável sobrepõe um período já existente (aberto ou histórico) — ajuste a data de início.",
      );
    }
    if (legitimatePredecessor) {
      await tx.billableRate.update({
        where: { id: legitimatePredecessor.id },
        data: { effectiveTo: effectiveFrom },
      });
    }

    const created = await tx.billableRate.create({
      data: {
        tenantId: TENANT_ID,
        space,
        scope,
        taskId: input.taskId ?? null,
        projectPlanId: input.projectPlanId ?? null,
        contractId: input.contractId ?? null,
        clientId: input.clientId ?? null,
        userId: input.userId ?? null,
        billableCentsPerHour,
        effectiveFrom,
        createdById: actorId ?? null,
      },
    });

    // Mudança NORMAL de taxa — logInfo (não persiste em TechnicalLogEvent).
    await logInfo({
      scope: "jornada-finance",
      action: "billable-rate-changed",
      message: "Valor faturável/hora foi alterado.",
      tenantId: TENANT_ID,
      space,
      userId: actorId,
      metadata: {
        rateId: created.id,
        billableScope: scope,
        scopeId,
        effectiveFrom: effectiveFrom.toISOString(),
        closedPreviousRateId: legitimatePredecessor?.id ?? null,
      },
    });

    return toBillableRateDTO(created);
  });
}

/**
 * Resolve o valor faturável/hora vigente em `at`, na hierarquia Task >
 * Project > Contract > Client > User+Space > Space — para no primeiro nível que tiver
 * uma vigência ativa. `projectName` (Task) NUNCA entra aqui: não é chave
 * financeira, é rótulo livre.
 *
 * `SPACE` é o último nível e o único sempre presente: é a taxa padrão do
 * espaço (o "valor/hora da MyFamily"). Continuar devolvendo `null` quando
 * nem ela existe é deliberado — quem chama precisa distinguir "não
 * configurado" de "zero", e cobrar R$ 0 por esquecimento de cadastro seria
 * pior que recusar a operação.
 */
export async function resolveBillableRate(params: {
  space: string;
  at: Date;
  taskId?: string | null;
  projectPlanId?: string | null;
  contractId?: string | null;
  clientId?: string | null;
  userId?: string | null;
}): Promise<BillableRateResolution | null> {
  const levels: Array<{ scope: BillableRateScope; scopeId: string | null }> = [
    { scope: "TASK", scopeId: params.taskId ?? null },
    { scope: "PROJECT", scopeId: params.projectPlanId ?? null },
    { scope: "CONTRACT", scopeId: params.contractId ?? null },
    { scope: "CLIENT", scopeId: params.clientId ?? null },
    { scope: "USER_SPACE", scopeId: params.userId ?? null },
    // O próprio espaço é o "id" deste nível — por isso nunca é pulado pelo
    // `if (!level.scopeId) continue` abaixo.
    { scope: "SPACE", scopeId: params.space },
  ];

  for (const level of levels) {
    if (!level.scopeId) continue;
    const row = await prisma.billableRate.findFirst({
      where: {
        ...billableScopeWhere(params.space, level.scope, level.scopeId),
        effectiveFrom: { lte: params.at },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: params.at } }],
      },
      orderBy: { effectiveFrom: "desc" },
    });
    if (row) {
      return { rate: toBillableRateDTO(row), resolvedScope: level.scope };
    }
  }
  return null;
}
