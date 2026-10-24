/**
 * Relatório financeiro da Jornada (Fase 9.3B) — apura TaskTimeEntry contra
 * LaborCostRate/BillableRate vigentes. Só leitura; nunca gera Invoice.
 *
 * Reaproveita os MESMOS helpers de fuso de `lib/jornada/repository.ts`
 * (`classify-hours.ts`, `usuarios/repository.ts:getSchedules`) pra cortar o
 * período no dia LOCAL de cada pessoa — a mesma correção de fuso da Jornada,
 * sem duplicá-la nem alterá-la (getJornada continua intocado). O que este
 * arquivo NÃO reaproveita é a orquestração em si (a busca/agrupamento), que
 * é uma versão própria e mais simples: só entries HUMAN com `performedById`
 * resolvido entram na apuração financeira (AI/SYSTEM/MONITORING não tem
 * custo/hora nem é faturado).
 *
 * Todas as taxas são buscadas em LOTE (poucos `findMany`, nunca 1 por
 * entry/pessoa/tarefa) — mesma disciplina de performance da Fase de
 * otimização da Jornada.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSchedule, getSchedules } from "@backend/lib/usuarios/repository";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import {
  zonedTimeToUtc,
  dayKeyInZone,
} from "@backend/lib/usuarios/classify-hours";
import type { WorkScheduleDTO } from "@backend/lib/usuarios/types";
import { isRateActiveAt } from "./repository";
import { valuateEntry } from "./valuation";
import type {
  JornadaFinanceReport,
  FinanceReportTotals,
  FinanceByUserRow,
  FinanceByTaskRow,
  FinanceByClientRow,
  FinanceByContractRow,
  EntryValuation,
} from "./types";

const TENANT_ID = "leadforge";
const TIMEZONE_WIDEN_MS = 26 * 60 * 60 * 1000;

function parseDateParts(dateStr: string): {
  year: number;
  month: number;
  day: number;
} {
  const [year, month, day] = dateStr.split("-").map(Number);
  return { year, month, day };
}

function nextDateStr(dateStr: string): string {
  const { year, month, day } = parseDateParts(dateStr);
  const d = new Date(Date.UTC(year, month - 1, day + 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate(),
  ).padStart(2, "0")}`;
}

function zeroTotals(): FinanceReportTotals {
  return {
    regularSeconds: 0,
    overtimeSeconds: 0,
    unclassifiedSeconds: 0,
    laborCostCents: 0,
    billableAmountCents: 0,
    grossMarginCents: 0,
  };
}

function addValuation(acc: FinanceReportTotals, v: EntryValuation): void {
  acc.regularSeconds += v.regularSeconds;
  acc.overtimeSeconds += v.overtimeSeconds;
  acc.unclassifiedSeconds += v.unclassifiedSeconds;
  if (v.laborCostCents != null) acc.laborCostCents += v.laborCostCents;
  if (v.billableAmountCents != null)
    acc.billableAmountCents += v.billableAmountCents;
  if (v.grossMarginCents != null) acc.grossMarginCents += v.grossMarginCents;
}

interface RateRow {
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

function groupBy<T, K>(rows: T[], keyOf: (row: T) => K | null): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key == null) continue;
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  return map;
}

/** Vigência ativa em `at` dentro de uma lista pequena (poucas vigências por
 *  escopo) — nunca mais de 1 bate, por construção (ver setLaborCostRate/
 *  setBillableRate: sobreposição é rejeitada na escrita). */
function findActive<T extends RateRow>(
  rows: T[] | undefined,
  at: Date,
): T | null {
  if (!rows) return null;
  return rows.find((r) => isRateActiveAt(r, at)) ?? null;
}

type TaskTimeEntryWithTask = Prisma.TaskTimeEntryGetPayload<{
  include: {
    task: {
      select: {
        id: true;
        title: true;
        clientId: true;
        contractId: true;
        projectPlanId: true;
      };
    };
  };
}>;

/**
 * Relatório financeiro do período [fromDate, toDate] (mesmo contrato de
 * datas de `getJornada`: YYYY-MM-DD, inclusivo, no fuso de cada pessoa).
 * `userId` filtra pra um único colaborador; omitido = todos do espaço ativo.
 *
 * Permissão de quem pode CHAMAR esta função é responsabilidade do caller
 * (rota da API) — esta função não sabe nada sobre `role`/sessão, mesmo
 * padrão de `getJornada`.
 */
export async function getJornadaFinanceReport(
  fromDate: string,
  toDate: string,
  userId?: string,
): Promise<JornadaFinanceReport> {
  const space = await getActiveSpaceId();

  const individualSchedule = userId ? await getSchedule(userId, space) : null;
  const referenceTimezone = individualSchedule?.timezone ?? DEFAULT_TIMEZONE;

  const { year: fy, month: fm, day: fd } = parseDateParts(fromDate);
  const { year: ty, month: tm, day: td } = parseDateParts(nextDateStr(toDate));
  const referenceStart = zonedTimeToUtc(fy, fm, fd, 0, referenceTimezone);
  const referenceEndExclusive = zonedTimeToUtc(
    ty,
    tm,
    td,
    0,
    referenceTimezone,
  );

  const entries = await prisma.taskTimeEntry.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      executor: "HUMAN",
      startedAt: {
        gte: new Date(referenceStart.getTime() - TIMEZONE_WIDEN_MS),
        lt: new Date(referenceEndExclusive.getTime() + TIMEZONE_WIDEN_MS),
      },
      ...(userId ? { performedById: userId } : {}),
    },
    orderBy: { startedAt: "asc" },
    include: {
      task: {
        select: {
          id: true,
          title: true,
          clientId: true,
          contractId: true,
          projectPlanId: true,
        },
      },
    },
  });

  const distinctPerformerIds = [
    ...new Set(
      entries
        .map((e) => e.performedById)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const performerSchedules = new Map<string, WorkScheduleDTO>();
  if (individualSchedule && userId)
    performerSchedules.set(userId, individualSchedule);
  const missingScheduleIds = distinctPerformerIds.filter(
    (id) => !performerSchedules.has(id),
  );
  if (missingScheduleIds.length) {
    const batch = await getSchedules(missingScheduleIds, space);
    for (const [id, schedule] of batch) performerSchedules.set(id, schedule);
  }
  function timezoneFor(e: TaskTimeEntryWithTask): string {
    if (e.performedById) {
      return (
        performerSchedules.get(e.performedById)?.timezone ?? DEFAULT_TIMEZONE
      );
    }
    return DEFAULT_TIMEZONE;
  }

  const inRangeEntries = entries
    .map((e) => ({
      entry: e,
      dayKey: dayKeyInZone(e.startedAt, timezoneFor(e)),
    }))
    .filter(({ dayKey }) => dayKey >= fromDate && dayKey <= toDate)
    // Apuração financeira só existe pra HUMAN com executor resolvido —
    // histórico HUMAN sem performedById (anterior à Fase 8.6) não é
    // atribuível a ninguém, mesmo critério de `byUser` em getJornada.
    .filter(({ entry }) => entry.performedById != null);

  // ---- Busca em LOTE de todas as taxas relevantes (nunca 1 por entry) ----
  const distinctUserIds = [
    ...new Set(
      inRangeEntries.map(({ entry }) => entry.performedById as string),
    ),
  ];
  const distinctTaskIds = [
    ...new Set(inRangeEntries.map(({ entry }) => entry.taskId)),
  ];
  const distinctClientIds = [
    ...new Set(
      inRangeEntries
        .map(({ entry }) => entry.task?.clientId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const distinctProjectIds = [
    ...new Set(
      inRangeEntries
        .map(({ entry }) => entry.task?.projectPlanId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const distinctContractIds = [
    ...new Set(
      inRangeEntries
        .map(({ entry }) => entry.task?.contractId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];

  const [
    laborRates,
    taskRates,
    projectRates,
    contractRates,
    clientRates,
    userRates,
  ] = await Promise.all([
    distinctUserIds.length
      ? prisma.laborCostRate.findMany({
          where: {
            tenantId: TENANT_ID,
            space,
            userId: { in: distinctUserIds },
          },
        })
      : Promise.resolve([]),
    distinctTaskIds.length
      ? prisma.billableRate.findMany({
          where: {
            tenantId: TENANT_ID,
            space,
            scope: "TASK",
            taskId: { in: distinctTaskIds },
          },
        })
      : Promise.resolve([]),
    distinctProjectIds.length
      ? prisma.billableRate.findMany({
          where: {
            tenantId: TENANT_ID,
            space,
            scope: "PROJECT",
            projectPlanId: { in: distinctProjectIds },
          },
        })
      : Promise.resolve([]),
    distinctContractIds.length
      ? prisma.billableRate.findMany({
          where: {
            tenantId: TENANT_ID,
            space,
            scope: "CONTRACT",
            contractId: { in: distinctContractIds },
          },
        })
      : Promise.resolve([]),
    distinctClientIds.length
      ? prisma.billableRate.findMany({
          where: {
            tenantId: TENANT_ID,
            space,
            scope: "CLIENT",
            clientId: { in: distinctClientIds },
          },
        })
      : Promise.resolve([]),
    distinctUserIds.length
      ? prisma.billableRate.findMany({
          where: {
            tenantId: TENANT_ID,
            space,
            scope: "USER_SPACE",
            userId: { in: distinctUserIds },
          },
        })
      : Promise.resolve([]),
  ]);

  const laborByUser = groupBy(laborRates, (r) => r.userId);
  const billableByTask = groupBy(taskRates, (r) => r.taskId);
  const billableByProject = groupBy(projectRates, (r) => r.projectPlanId);
  const billableByContract = groupBy(contractRates, (r) => r.contractId);
  const billableByClient = groupBy(clientRates, (r) => r.clientId);
  const billableByUser = groupBy(userRates, (r) => r.userId);

  /** Task > Project > Contract > Client > User+Space — para no primeiro nível ativo. */
  function resolveBillableCents(
    task: {
      id: string;
      clientId: string | null;
      contractId: string | null;
      projectPlanId: string | null;
    },
    performerId: string,
    at: Date,
  ): number | null {
    const byTask = findActive(billableByTask.get(task.id), at);
    if (byTask) return byTask.billableCentsPerHour;
    if (task.projectPlanId) {
      const byProject = findActive(
        billableByProject.get(task.projectPlanId),
        at,
      );
      if (byProject) return byProject.billableCentsPerHour;
    }
    if (task.contractId) {
      const byContract = findActive(
        billableByContract.get(task.contractId),
        at,
      );
      if (byContract) return byContract.billableCentsPerHour;
    }
    if (task.clientId) {
      const byClient = findActive(billableByClient.get(task.clientId), at);
      if (byClient) return byClient.billableCentsPerHour;
    }
    const byUser = findActive(billableByUser.get(performerId), at);
    return byUser ? byUser.billableCentsPerHour : null;
  }

  // ---- Nomes (batch — mesmo padrão de getJornada) ----
  const [users, tasksClients, tasksContracts] = await Promise.all([
    distinctUserIds.length
      ? prisma.user.findMany({
          where: { id: { in: distinctUserIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    distinctClientIds.length
      ? prisma.client.findMany({
          where: { id: { in: distinctClientIds } },
          select: { id: true, companyName: true },
        })
      : Promise.resolve([]),
    distinctContractIds.length
      ? prisma.contract.findMany({
          where: { id: { in: distinctContractIds } },
          select: { id: true, title: true },
        })
      : Promise.resolve([]),
  ]);
  const userNameById = new Map(users.map((u) => [u.id, u.name]));
  const clientNameById = new Map(
    tasksClients.map((c) => [c.id, c.companyName]),
  );
  const contractTitleById = new Map(tasksContracts.map((c) => [c.id, c.title]));

  // ---- Valoriza CADA entry e acumula nas 4 dimensões pedidas ----
  const totals = zeroTotals();
  const byUserMap = new Map<string, FinanceByUserRow>();
  const byTaskMap = new Map<string, FinanceByTaskRow>();
  const byClientMap = new Map<string, FinanceByClientRow>();
  const byContractMap = new Map<string, FinanceByContractRow>();

  for (const { entry } of inRangeEntries) {
    const performerId = entry.performedById as string;
    const task = entry.task;
    const laborRate = findActive(laborByUser.get(performerId), entry.startedAt);
    const billableRateCents = task
      ? resolveBillableCents(task, performerId, entry.startedAt)
      : (findActive(billableByUser.get(performerId), entry.startedAt)
          ?.billableCentsPerHour ?? null);

    const valuation = valuateEntry({
      seconds: entry.seconds,
      regularSeconds: entry.regularSeconds,
      overtimeSeconds: entry.overtimeSeconds,
      laborRateCents: laborRate?.costCentsPerHour ?? null,
      overtimeMultiplierBasisPoints:
        laborRate?.overtimeMultiplierBasisPoints ?? null,
      billableRateCents,
    });

    addValuation(totals, valuation);

    let userRow = byUserMap.get(performerId);
    if (!userRow) {
      userRow = {
        userId: performerId,
        name: userNameById.get(performerId) ?? "Usuário",
        ...zeroTotals(),
      };
      byUserMap.set(performerId, userRow);
    }
    addValuation(userRow, valuation);

    if (task) {
      let taskRow = byTaskMap.get(task.id);
      if (!taskRow) {
        taskRow = { taskId: task.id, title: task.title, ...zeroTotals() };
        byTaskMap.set(task.id, taskRow);
      }
      addValuation(taskRow, valuation);

      if (task.clientId) {
        let clientRow = byClientMap.get(task.clientId);
        if (!clientRow) {
          clientRow = {
            clientId: task.clientId,
            name: clientNameById.get(task.clientId) ?? "Cliente",
            ...zeroTotals(),
          };
          byClientMap.set(task.clientId, clientRow);
        }
        addValuation(clientRow, valuation);
      }

      if (task.contractId) {
        let contractRow = byContractMap.get(task.contractId);
        if (!contractRow) {
          contractRow = {
            contractId: task.contractId,
            title: contractTitleById.get(task.contractId) ?? "Contrato",
            ...zeroTotals(),
          };
          byContractMap.set(task.contractId, contractRow);
        }
        addValuation(contractRow, valuation);
      }
    }
  }

  return {
    from: fromDate,
    to: toDate,
    totals,
    byUser: Array.from(byUserMap.values()).sort(
      (a, b) => b.laborCostCents - a.laborCostCents,
    ),
    byTask: Array.from(byTaskMap.values()).sort(
      (a, b) => b.billableAmountCents - a.billableAmountCents,
    ),
    byClient: Array.from(byClientMap.values()).sort(
      (a, b) => b.billableAmountCents - a.billableAmountCents,
    ),
    byContract: Array.from(byContractMap.values()).sort(
      (a, b) => b.billableAmountCents - a.billableAmountCents,
    ),
  };
}
