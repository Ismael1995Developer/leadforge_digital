/**
 * Coleta do trabalho REALIZADO para fechamento e relatórios.
 *
 * Fonte das horas: TaskTimeEntry HUMAN (cronômetro ou lançamento manual),
 * nunca Task.estimatedMinutes. A origem vem da Task:
 * - `ticketId` preenchido  → TICKET_TIME (Client = Ticket.clientId);
 * - senão `projectPlanId`  → PROJECT_TIME (Client = ProjectPlan.clientId).
 * O Client é sempre o do projeto/chamado, lido ao vivo — a Task não guarda
 * cópia (mesma regra de `ProjectPlan.clientId`). Tasks de contrato, CRM ou
 * internas não entram: já são cobertas por contrato/mensalidade.
 *
 * Hora de PROJETO só é cobrável conforme `ProjectPlan.billingModel`
 * (HOURLY; HYBRID só em Task autorizada como adicional). Sem modalidade ou
 * FIXED_PRICE, a hora é coletada — conta em realizado e custo — mas sai da
 * cobrança com motivo (ver `priceTimeEntry`).
 *
 * Taxa de PROJETO: hierarquia de `jornada/finance/repository.ts:
 * resolveBillableRate` (Task > Contract > Client > User+Space), resolvida em
 * LOTE no instante de cada entrada; depois a Hora de Projeto do espaço
 * (`PricingSettings.projectHourlyRateCents`) e, só sem ela, o BillableRate
 * SPACE legado. A Hora de Chamado nunca entra aqui. Taxa de CHAMADO: o snapshot
 * `Ticket.hourlyRateCentsSnapshot` congelado na triagem — o valor/hora que o
 * solicitante viu no e-mail.
 */

import type { Prisma, BillingLineSource, TimeExecutor } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { isRateActiveAt } from "@backend/lib/jornada/finance/repository";
import {
  configuredDefaultRateCents,
  priceTimeEntry,
  feeAmountsFor,
} from "./pricing";
import type {
  CollectedFeeItem,
  CollectedTimeItem,
  RateSource,
  TimeSourceType,
} from "./types";

export type Db = typeof prisma | Prisma.TransactionClient;

export interface CollectFilters {
  tenantId: string;
  space: string;
  periodStart: Date;
  periodEnd: Date;
  clientId?: string;
  projectPlanId?: string;
  ticketId?: string;
  userId?: string;
  /**
   * Executores coletados. Padrão: HUMAN e AI (hora de IA é faturável, com
   * origem confiável). SYSTEM e MONITORING nunca são faturáveis. O dry-run
   * passa só HUMAN para reproduzir a regra anterior.
   */
  executors?: TimeExecutor[];
  /**
   * Base LEGADA de chamado: pela data da sessão, em qualquer status. Só o
   * dry-run liga isto, para comparar com a regra vigente até aqui.
   */
  legacyTicketBasis?: boolean;
}

interface RateRow {
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

function findActive<T extends RateRow>(
  rows: T[] | undefined,
  at: Date,
): T | null {
  if (!rows) return null;
  return rows.find((r) => isRateActiveAt(r, at)) ?? null;
}

function groupBy<T>(
  rows: T[],
  keyOf: (row: T) => string | null,
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key == null) continue;
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  return map;
}

async function activeClaims(
  db: Db,
  tenantId: string,
  sourceTypes: BillingLineSource[],
  sourceIds: string[],
): Promise<Map<string, string>> {
  if (!sourceIds.length) return new Map();
  const rows = await db.billingLine.findMany({
    where: {
      tenantId,
      releasedAt: null,
      sourceType: { in: sourceTypes },
      sourceId: { in: sourceIds },
    },
    select: { sourceType: true, sourceId: true, billingRunId: true },
  });
  return new Map(
    rows.map((r) => [`${r.sourceType}:${r.sourceId}`, r.billingRunId]),
  );
}

export async function collectTimeItems(
  db: Db,
  f: CollectFilters,
): Promise<CollectedTimeItem[]> {
  // Com Client, restringe primeiro aos projetos/chamados DELE — a Task nunca
  // decide o Client sozinha.
  let taskWhere: Prisma.TaskWhereInput;
  if (f.clientId) {
    const [tickets, plans] = await Promise.all([
      db.ticket.findMany({
        where: { tenantId: f.tenantId, space: f.space, clientId: f.clientId },
        select: { id: true },
      }),
      db.projectPlan.findMany({
        where: {
          tenantId: f.tenantId,
          space: f.space,
          clientId: f.clientId,
          deletedAt: null,
        },
        select: { id: true },
      }),
    ]);
    const ticketIds = tickets.map((t) => t.id);
    const planIds = plans.map((p) => p.id);
    if (!ticketIds.length && !planIds.length) return [];
    taskWhere = {
      OR: [
        ...(ticketIds.length ? [{ ticketId: { in: ticketIds } }] : []),
        ...(planIds.length
          ? [{ ticketId: null, projectPlanId: { in: planIds } }]
          : []),
      ],
    };
  } else {
    taskWhere = {
      OR: [{ ticketId: { not: null } }, { projectPlanId: { not: null } }],
    };
  }
  if (f.ticketId) taskWhere = { AND: [taskWhere, { ticketId: f.ticketId }] };
  if (f.projectPlanId) {
    taskWhere = {
      AND: [taskWhere, { ticketId: null, projectPlanId: f.projectPlanId }],
    };
  }

  // Janela de seleção das sessões:
  // - projeto: pela data da sessão, aberto ou não;
  // - chamado ENCERRADO no período: TODAS as sessões ainda não faturadas,
  //   de qualquer data (competência = mês do encerramento);
  // - chamado não encerrado (ou encerrado sem data): só as sessões do
  //   período, para aparecerem como "aguardando encerramento" — nunca somam.
  const inWindow = { gte: f.periodStart, lt: f.periodEnd };
  let timeOr: Prisma.TaskTimeEntryWhereInput[];
  if (f.legacyTicketBasis) {
    timeOr = [{ startedAt: inWindow }];
  } else {
    const ticketScope = {
      tenantId: f.tenantId,
      space: f.space,
      ...(f.clientId ? { clientId: f.clientId } : {}),
      ...(f.ticketId ? { id: f.ticketId } : {}),
    };
    const [closedHere, converted, notClosed] = await Promise.all([
      db.ticket.findMany({
        where: {
          ...ticketScope,
          status: "CLOSED",
          closedAt: inWindow,
          OR: [
            { closureReason: null },
            { closureReason: { not: "CONVERTED_TO_PROJECT" } },
          ],
        },
        select: { id: true },
      }),
      // Chamado CONVERTIDO em projeto: as sessões viram horas do projeto,
      // pela data de cada sessão (não pelo encerramento).
      db.ticket.findMany({
        where: {
          ...ticketScope,
          status: "CLOSED",
          closureReason: "CONVERTED_TO_PROJECT",
        },
        select: { id: true },
      }),
      db.ticket.findMany({
        where: {
          ...ticketScope,
          OR: [{ status: { not: "CLOSED" } }, { closedAt: null }],
        },
        select: { id: true },
      }),
    ]);
    timeOr = [
      { startedAt: inWindow, task: { ticketId: null } },
      ...(closedHere.length
        ? [{ task: { ticketId: { in: closedHere.map((t) => t.id) } } }]
        : []),
      ...(converted.length
        ? [
            {
              startedAt: inWindow,
              task: { ticketId: { in: converted.map((t) => t.id) } },
            },
          ]
        : []),
      ...(notClosed.length
        ? [
            {
              startedAt: inWindow,
              task: { ticketId: { in: notClosed.map((t) => t.id) } },
            },
          ]
        : []),
    ];
  }

  const entries = await db.taskTimeEntry.findMany({
    where: {
      tenantId: f.tenantId,
      space: f.space,
      executor: { in: f.executors ?? ["HUMAN", "AI"] },
      OR: timeOr,
      ...(f.userId ? { performedById: f.userId } : {}),
      task: { tenantId: f.tenantId, space: f.space, ...taskWhere },
    },
    orderBy: { startedAt: "asc" },
    select: {
      id: true,
      seconds: true,
      regularSeconds: true,
      overtimeSeconds: true,
      startedAt: true,
      performedById: true,
      createdById: true,
      executor: true,
      origin: true,
      task: {
        select: {
          id: true,
          title: true,
          ticketId: true,
          projectPlanId: true,
          contractId: true,
          additionalBillingAuthorizedAt: true,
        },
      },
    },
  });
  if (!entries.length) return [];

  const ticketIds = [
    ...new Set(entries.map((e) => e.task.ticketId).filter(Boolean)),
  ] as string[];
  const planIds = [
    ...new Set(
      entries
        .filter((e) => !e.task.ticketId && e.task.projectPlanId)
        .map((e) => e.task.projectPlanId as string),
    ),
  ];

  const [tickets, plans] = await Promise.all([
    ticketIds.length
      ? db.ticket.findMany({
          where: {
            id: { in: ticketIds },
            tenantId: f.tenantId,
            space: f.space,
          },
          select: {
            id: true,
            code: true,
            protocol: true,
            clientId: true,
            projectPlanId: true,
            billingKind: true,
            hourlyRateCentsSnapshot: true,
            status: true,
            closedAt: true,
            closureReason: true,
          },
        })
      : Promise.resolve([]),
    planIds.length
      ? db.projectPlan.findMany({
          where: {
            id: { in: planIds },
            tenantId: f.tenantId,
            space: f.space,
            deletedAt: null,
          },
          select: { id: true, name: true, clientId: true, billingModel: true },
        })
      : Promise.resolve([]),
  ]);
  // Chamados convertidos: o projeto de ORIGEM recebe as horas.
  const convertedTicketIds = f.legacyTicketBasis
    ? []
    : tickets
        .filter(
          (t) =>
            t.status === "CLOSED" && t.closureReason === "CONVERTED_TO_PROJECT",
        )
        .map((t) => t.id);
  const originPlans = convertedTicketIds.length
    ? await db.projectPlan.findMany({
        where: {
          originTicketId: { in: convertedTicketIds },
          tenantId: f.tenantId,
          space: f.space,
          deletedAt: null,
        },
        select: {
          id: true,
          name: true,
          clientId: true,
          billingModel: true,
          originTicketId: true,
        },
      })
    : [];
  const planByOrigin = new Map(
    originPlans.map((p) => [p.originTicketId as string, p]),
  );
  const ticketById = new Map(tickets.map((t) => [t.id, t]));
  const planById = new Map(plans.map((p) => [p.id, p]));

  interface Resolved {
    e: (typeof entries)[number];
    sourceType: TimeSourceType;
    ticket: (typeof tickets)[number] | null;
    plan: (typeof plans)[number] | null;
    clientId: string | null;
  }

  // Resolve origem e Client; descarta o que não pertence ao escopo.
  const resolved: Resolved[] = entries.flatMap((e): Resolved[] => {
    if (e.task.ticketId) {
      const ticket = ticketById.get(e.task.ticketId);
      if (!ticket) return [];
      const origin = planByOrigin.get(ticket.id);
      if (origin) {
        // Chamado convertido: hora de PROJETO (taxa e modalidade do
        // projeto), com o chamado preservado como origem.
        if (f.clientId && origin.clientId !== f.clientId) return [];
        return [
          {
            e,
            sourceType: "PROJECT_TIME",
            ticket,
            plan: origin,
            clientId: origin.clientId,
          },
        ];
      }
      if (f.clientId && ticket.clientId !== f.clientId) return [];
      return [
        {
          e,
          sourceType: "TICKET_TIME",
          ticket,
          plan: null,
          clientId: ticket.clientId,
        },
      ];
    }
    const plan = planById.get(e.task.projectPlanId as string);
    if (!plan) return [];
    if (f.clientId && plan.clientId !== f.clientId) return [];
    return [
      {
        e,
        sourceType: "PROJECT_TIME",
        ticket: null,
        plan,
        clientId: plan.clientId,
      },
    ];
  });
  if (!resolved.length) return [];

  // ---- Taxas em LOTE (nunca uma consulta por entrada) ----
  const projectEntries = resolved.filter(
    (r) => r.sourceType === "PROJECT_TIME",
  );
  const performerIds = [
    ...new Set(resolved.map((r) => r.e.performedById).filter(Boolean)),
  ] as string[];
  const taskIds = [...new Set(projectEntries.map((r) => r.e.task.id))];
  const projectIds = [
    ...new Set(projectEntries.map((r) => r.plan?.id).filter(Boolean)),
  ] as string[];
  const contractIds = [
    ...new Set(projectEntries.map((r) => r.e.task.contractId).filter(Boolean)),
  ] as string[];
  const clientIds = [
    ...new Set(projectEntries.map((r) => r.clientId).filter(Boolean)),
  ] as string[];

  const rateScopes: Prisma.BillableRateWhereInput[] = [
    {
      scope: "SPACE",
      taskId: null,
      contractId: null,
      clientId: null,
      userId: null,
    },
  ];
  if (taskIds.length)
    rateScopes.push({ scope: "TASK", taskId: { in: taskIds } });
  if (projectIds.length)
    rateScopes.push({ scope: "PROJECT", projectPlanId: { in: projectIds } });
  if (contractIds.length)
    rateScopes.push({ scope: "CONTRACT", contractId: { in: contractIds } });
  if (clientIds.length)
    rateScopes.push({ scope: "CLIENT", clientId: { in: clientIds } });
  if (performerIds.length)
    rateScopes.push({ scope: "USER_SPACE", userId: { in: performerIds } });

  const [billableRates, laborRates, settings] = await Promise.all([
    projectEntries.length
      ? db.billableRate.findMany({
          where: { tenantId: f.tenantId, space: f.space, OR: rateScopes },
          orderBy: { effectiveFrom: "desc" },
        })
      : Promise.resolve([]),
    performerIds.length
      ? db.laborCostRate.findMany({
          where: {
            tenantId: f.tenantId,
            space: f.space,
            userId: { in: performerIds },
          },
          orderBy: { effectiveFrom: "desc" },
        })
      : Promise.resolve([]),
    projectEntries.length
      ? db.pricingSettings.findUnique({
          where: { tenantId_space: { tenantId: f.tenantId, space: f.space } },
          select: { projectHourlyRateCents: true },
        })
      : Promise.resolve(null),
  ]);
  const projectDefaultCents = configuredDefaultRateCents(
    settings?.projectHourlyRateCents,
  );
  const byTask = groupBy(
    billableRates.filter((r) => r.scope === "TASK"),
    (r) => r.taskId,
  );
  const byProject = groupBy(
    billableRates.filter((r) => r.scope === "PROJECT"),
    (r) => r.projectPlanId,
  );
  const byContract = groupBy(
    billableRates.filter((r) => r.scope === "CONTRACT"),
    (r) => r.contractId,
  );
  const byClient = groupBy(
    billableRates.filter((r) => r.scope === "CLIENT"),
    (r) => r.clientId,
  );
  const byUser = groupBy(
    billableRates.filter((r) => r.scope === "USER_SPACE"),
    (r) => r.userId,
  );
  const spaceRates = billableRates.filter((r) => r.scope === "SPACE");
  const laborByUser = groupBy(laborRates, (r) => r.userId);

  function projectRate(
    r: Resolved,
  ): { cents: number; source: RateSource } | null {
    const at = r.e.startedAt;
    const levels: Array<
      [RateSource, (RateRow & { billableCentsPerHour: number }) | null]
    > = [
      ["TASK", findActive(byTask.get(r.e.task.id), at)],
      // Taxa ESPECÍFICA do projeto vale sobre contrato, cliente e
      // colaborador: a do colaborador nunca a substitui em silêncio.
      ["PROJECT", r.plan ? findActive(byProject.get(r.plan.id), at) : null],
      [
        "CONTRACT",
        r.e.task.contractId
          ? findActive(byContract.get(r.e.task.contractId), at)
          : null,
      ],
      ["CLIENT", r.clientId ? findActive(byClient.get(r.clientId), at) : null],
      [
        "USER_SPACE",
        r.e.performedById
          ? findActive(byUser.get(r.e.performedById), at)
          : null,
      ],
    ];
    for (const [source, row] of levels) {
      if (row) return { cents: row.billableCentsPerHour, source };
    }
    if (projectDefaultCents != null) {
      return { cents: projectDefaultCents, source: "PROJECT_DEFAULT" };
    }
    const legacy = findActive(spaceRates, at);
    return legacy
      ? { cents: legacy.billableCentsPerHour, source: "SPACE" }
      : null;
  }

  const claims = await activeClaims(
    db,
    f.tenantId,
    ["PROJECT_TIME", "TICKET_TIME"],
    resolved.map((r) => r.e.id),
  );

  return resolved.map((r) => {
    const labor = r.e.performedById
      ? findActive(laborByUser.get(r.e.performedById), r.e.startedAt)
      : null;
    const priced = priceTimeEntry({
      sourceType: r.sourceType,
      seconds: r.e.seconds,
      // IA não tem jornada: o tempo todo é hora normal (sem hora extra).
      regularSeconds: r.e.executor === "AI" ? r.e.seconds : r.e.regularSeconds,
      overtimeSeconds: r.e.executor === "AI" ? 0 : r.e.overtimeSeconds,
      executor: r.e.executor,
      origin: r.e.origin,
      hasClient: Boolean(r.clientId),
      ticket: r.ticket
        ? {
            billingKind: r.ticket.billingKind,
            hourlyRateCentsSnapshot: r.ticket.hourlyRateCentsSnapshot,
            ...(f.legacyTicketBasis
              ? {}
              : {
                  status: r.ticket.status,
                  closedAt: r.ticket.closedAt,
                  closureReason: r.ticket.closureReason,
                }),
          }
        : null,
      projectRate: r.sourceType === "PROJECT_TIME" ? projectRate(r) : null,
      project: r.plan
        ? {
            billingModel: r.plan.billingModel,
            additionalAuthorized:
              r.e.task.additionalBillingAuthorizedAt != null,
          }
        : null,
      laborRate: labor
        ? {
            costCentsPerHour: labor.costCentsPerHour,
            overtimeMultiplierBasisPoints: labor.overtimeMultiplierBasisPoints,
          }
        : null,
    });
    return {
      sourceType: r.sourceType,
      entryId: r.e.id,
      taskId: r.e.task.id,
      taskTitle: r.e.task.title,
      projectPlanId: r.plan?.id ?? null,
      projectName: r.plan?.name ?? null,
      ticketId: r.ticket?.id ?? null,
      ticketLabel: r.ticket ? (r.ticket.protocol ?? r.ticket.code) : null,
      ticketProjectPlanId: r.ticket?.projectPlanId ?? null,
      clientId: r.clientId,
      performedById: r.e.performedById,
      createdById: r.e.createdById,
      executor: r.e.executor,
      entryOrigin: r.e.origin,
      ticketStatus: r.ticket?.status ?? null,
      ticketClosedAt: r.ticket?.closedAt ?? null,
      ticketClosureReason: r.ticket?.closureReason ?? null,
      startedAt: r.e.startedAt,
      priced,
      // A sessão é UMA, qualquer que seja o tipo: faturada como chamado ela
      // não pode voltar como projeto (ex.: chamado convertido) nem o inverso.
      claimedRunId:
        claims.get(`PROJECT_TIME:${r.e.id}`) ??
        claims.get(`TICKET_TIME:${r.e.id}`) ??
        null,
    };
  });
}

/**
 * Taxas fixas (Beta e garantia estendida) de projetos cujo Beta ENCERROU no
 * período. O fim do Beta é o marco das duas: o monitoramento foi prestado e
 * a garantia começa a contar (`completedAt` da etapa BETA é a fonte única do
 * início da garantia — ver ProjectPlan.warrantyDaysSnapshot).
 *
 * Só de projeto HOURLY: em FIXED_PRICE e HYBRID as taxas fazem parte do
 * escopo contratado (entram no preço fechado), e sem modalidade nada é
 * cobrado.
 */
export async function collectFeeItems(
  db: Db,
  f: CollectFilters,
): Promise<CollectedFeeItem[]> {
  // Taxa fixa é do projeto, não de um chamado nem de um colaborador.
  if (f.ticketId || f.userId) return [];
  const plans = await db.projectPlan.findMany({
    where: {
      tenantId: f.tenantId,
      space: f.space,
      deletedAt: null,
      billingModel: "HOURLY",
      ...(f.clientId ? { clientId: f.clientId } : {}),
      ...(f.projectPlanId ? { id: f.projectPlanId } : {}),
      stages: {
        some: {
          code: "BETA",
          deletedAt: null,
          completedAt: { gte: f.periodStart, lt: f.periodEnd },
        },
      },
    },
    select: {
      id: true,
      name: true,
      clientId: true,
      betaActive: true,
      betaMonitoringFeeCents: true,
      warrantyDays: true,
      warrantyDaysSnapshot: true,
      extendedWarrantyFeeCents: true,
      stages: {
        where: { code: "BETA", deletedAt: null },
        select: { completedAt: true },
      },
    },
  });
  const items: CollectedFeeItem[] = [];
  for (const plan of plans) {
    const occurredAt = plan.stages[0]?.completedAt;
    if (!occurredAt) continue;
    for (const fee of feeAmountsFor({
      betaActive: plan.betaActive,
      betaMonitoringFeeCents: plan.betaMonitoringFeeCents,
      warrantyDays: plan.warrantyDaysSnapshot ?? plan.warrantyDays,
      extendedWarrantyFeeCents: plan.extendedWarrantyFeeCents,
    })) {
      items.push({
        sourceType: fee.sourceType,
        projectPlanId: plan.id,
        projectName: plan.name,
        clientId: plan.clientId,
        occurredAt,
        amountCents: fee.amountCents,
        claimedRunId: null,
      });
    }
  }
  const claims = await activeClaims(
    db,
    f.tenantId,
    ["BETA_MONITORING_FEE", "EXTENDED_WARRANTY_FEE"],
    [...new Set(items.map((i) => i.projectPlanId))],
  );
  for (const item of items) {
    item.claimedRunId =
      claims.get(`${item.sourceType}:${item.projectPlanId}`) ?? null;
  }
  return items;
}
