/**
 * Bloco C contra Postgres real (TEST_DATABASE_URL):
 * F3.1 chamado só CLOSED + faturável, competência pelo encerramento;
 * F3.2 taxa específica do projeto e precedência;
 * F5.1 hora de IA (origem confiável), SYSTEM/MONITORING fora;
 * F5.2 aviso de tarefa sem vínculo e vínculo posterior;
 * F6.1 conversão de chamado em projeto, sem cobrança dupla.
 *
 * Roda no tenant dos Tickets (`leadforge`) e espaço `myfamily`, mas tudo é
 * filtrado por um Client criado aqui — nada de outras suítes entra. Taxas
 * deliberadamente "estranhas": R$ 47,50 (projeto), R$ 123,45 (chamado).
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  const { getSpace } = await import("@backend/lib/spaces/config");
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("myfamily"),
    getActiveSpace: vi.fn().mockResolvedValue(getSpace("myfamily")),
  };
});

import { prisma } from "@backend/lib/prisma";
import { ConflictError, NotFoundError } from "@backend/lib/api";
import {
  createBillingRun,
  finalizeBillingRun,
  previewBillingRun,
} from "./repository";
import { linkTaskToWorkItem } from "@backend/lib/tarefas/link";
import { setBillableRate } from "@backend/lib/jornada/finance/repository";
import { setBillableRateSchema } from "@backend/lib/jornada/finance/validation";
import { convertTicketToProject } from "@backend/lib/tickets/closure-repository";
import { updateTicket } from "@backend/lib/tickets/repository";
import { loadClientStatement } from "./statement-repository";
import type { HourlyBillingScope } from "./types";

const TENANT = "leadforge";
const SPACE = "myfamily";
const HOUR = 3600;
const PROJECT_RATE = 4750; // R$ 47,50
const TICKET_RATE = 12345; // R$ 123,45
const USER_RATE = 9999;
const JAN = new Date("2026-01-01T00:00:00Z");

const scope: HourlyBillingScope = {
  tenantId: TENANT,
  space: SPACE,
  canSeeCost: false,
};
const actor = { id: null, name: "Teste" };
const randomNumber = () => 2_000_000 + Math.floor(Math.random() * 90_000_000);

interface Fx {
  client: string;
  otherClient: string;
  plan: string;
  taskProject: string;
  user: string;
  agent: string;
}
let fx: Fx;
const created = {
  tickets: [] as string[],
  tasks: [] as string[],
  plans: [] as string[],
  clients: [] as string[],
  users: [] as string[],
  rateIds: [] as string[],
};

const period = (start: string, end: string) => ({
  clientId: fx.client,
  startDate: start,
  endDate: end,
});
const sept = () => period("2026-09-01", "2026-09-30");
const oct = () => period("2026-10-01", "2026-10-31");
const nov = () => period("2026-11-01", "2026-11-30");

async function mkTicket(
  over: Partial<{
    status:
      | "OPEN"
      | "IN_PROGRESS"
      | "WAITING"
      | "RESOLVED"
      | "CLOSED"
      | "CANCELLED";
    closedAt: Date | null;
    billingKind: "BILLABLE" | "NON_BILLABLE_OTHER" | "PENDING";
    clientId: string;
    closureReason: "REQUESTER_ACCEPTED" | "CONVERTED_TO_PROJECT" | null;
  }> = {},
) {
  const number = randomNumber();
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      number,
      code: `BC-${number}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `s-${number}@exemplo.test`,
      clientId: over.clientId ?? fx.client,
      billingKind: over.billingKind ?? "BILLABLE",
      hourlyRateCentsSnapshot: TICKET_RATE,
      status: over.status ?? "IN_PROGRESS",
      closedAt: over.closedAt ?? null,
      closureReason: over.closureReason ?? null,
    },
  });
  created.tickets.push(ticket.id);
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Tarefa do chamado",
      ticketId: ticket.id,
      status: "DONE",
    },
  });
  created.tasks.push(task.id);
  return { ticket, task };
}

async function mkTask(over: Record<string, unknown> = {}) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Tarefa",
      status: "DONE",
      ...over,
    },
  });
  created.tasks.push(task.id);
  return task;
}

async function entry(
  taskId: string,
  startedAtIso: string,
  seconds: number,
  extra: Partial<{
    executor: "HUMAN" | "AI" | "SYSTEM" | "MONITORING";
    origin: "TIMER" | "MANUAL" | null;
  }> = {},
) {
  const executor = extra.executor ?? "HUMAN";
  const startedAt = new Date(startedAtIso);
  return prisma.taskTimeEntry.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      taskId,
      executor,
      origin: extra.origin === undefined ? "TIMER" : extra.origin,
      seconds,
      regularSeconds: executor === "HUMAN" ? seconds : null,
      overtimeSeconds: executor === "HUMAN" ? 0 : null,
      startedAt,
      endedAt: new Date(startedAt.getTime() + seconds * 1000),
      performedById: executor === "HUMAN" ? fx.user : null,
      createdById: executor === "HUMAN" ? fx.user : fx.agent,
    },
  });
}

async function rate(data: {
  scope: "TASK" | "PROJECT" | "USER_SPACE";
  cents: number;
  taskId?: string;
  projectPlanId?: string;
  userId?: string;
  effectiveTo?: Date;
}) {
  const row = await prisma.billableRate.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      scope: data.scope,
      taskId: data.taskId ?? null,
      projectPlanId: data.projectPlanId ?? null,
      userId: data.userId ?? null,
      billableCentsPerHour: data.cents,
      effectiveFrom: JAN,
      effectiveTo: data.effectiveTo ?? null,
    },
  });
  created.rateIds.push(row.id);
}

const linesOf = async (p: ReturnType<typeof sept>) =>
  (await previewBillingRun(scope, p)).lines;

beforeEach(async () => {
  for (const k of Object.keys(created) as Array<keyof typeof created>) {
    created[k].length = 0;
  }
  const user = await prisma.user.create({
    data: {
      email: `u-${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Executora",
      role: "admin",
      spaces: [SPACE],
    },
  });
  const agent = await prisma.user.create({
    data: {
      email: `a-${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Agente",
      role: "colaborador",
      kind: "AI",
      spaces: [SPACE],
    },
  });
  created.users.push(user.id, agent.id);
  const client = await prisma.client.create({
    data: { tenantId: TENANT, space: SPACE, companyName: "Cliente C" },
  });
  const otherClient = await prisma.client.create({
    data: { tenantId: TENANT, space: SPACE, companyName: "Outro Cliente C" },
  });
  created.clients.push(client.id, otherClient.id);
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      name: "Projeto C",
      clientId: client.id,
      billingModel: "HOURLY",
      startDate: new Date("2026-08-01T12:00:00Z"),
      endDate: new Date("2026-12-01T12:00:00Z"),
    },
  });
  created.plans.push(plan.id);
  const taskProject = await mkTask({ projectPlanId: plan.id });
  fx = {
    client: client.id,
    otherClient: otherClient.id,
    plan: plan.id,
    taskProject: taskProject.id,
    user: user.id,
    agent: agent.id,
  };
  // Taxa do PROJETO (R$ 47,50) — sem nenhuma taxa padrão do espaço.
  await rate({ scope: "PROJECT", cents: PROJECT_RATE, projectPlanId: plan.id });
});

afterEach(async () => {
  const clientIds = created.clients;
  const runs = await prisma.billingRun.findMany({
    where: { clientId: { in: clientIds } },
    select: { id: true },
  });
  await prisma.billingLine.deleteMany({
    where: { billingRunId: { in: runs.map((r) => r.id) } },
  });
  await prisma.billingRun.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.taskTimeEntry.deleteMany({
    where: { taskId: { in: created.tasks } },
  });
  await prisma.userActivityEvent.deleteMany({
    where: { entityId: { in: created.tasks } },
  });
  await prisma.billableRate.deleteMany({
    where: {
      OR: [
        { id: { in: created.rateIds } },
        { projectPlanId: { in: created.plans } },
      ],
    },
  });
  await prisma.task.deleteMany({ where: { id: { in: created.tasks } } });
  await prisma.commercialFlowEvent.deleteMany({
    where: { ticketId: { in: created.tickets } },
  });
  await prisma.projectPlan.deleteMany({ where: { id: { in: created.plans } } });
  await prisma.ticket.deleteMany({ where: { id: { in: created.tickets } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  await prisma.user.deleteMany({ where: { id: { in: created.users } } });
});

describe("F3.1 — chamado só CLOSED + faturável, competência pelo encerramento", () => {
  it.each(["OPEN", "IN_PROGRESS", "WAITING", "RESOLVED"] as const)(
    "chamado %s não cobra e fica visível como aguardando encerramento",
    async (status) => {
      const { task } = await mkTicket({ status });
      await entry(task.id, "2026-09-11T13:00:00Z", HOUR);
      const p = await previewBillingRun(scope, sept());
      expect(p.lines).toHaveLength(0);
      expect(p.totals.totalAmountCents).toBe(0);
      expect(p.warnings.excluded).toEqual([
        { reason: "TICKET_NOT_CLOSED", count: 1, seconds: HOUR },
      ]);
    },
  );

  it("chamado cancelado nunca cobra", async () => {
    const { task } = await mkTicket({ status: "CANCELLED" });
    await entry(task.id, "2026-09-11T13:00:00Z", HOUR);
    const p = await previewBillingRun(scope, sept());
    expect(p.lines).toHaveLength(0);
    expect(p.warnings.excluded.map((w) => w.reason)).toEqual([
      "TICKET_CANCELLED",
    ]);
  });

  it("encerrado em outubro cobra TODAS as sessões em outubro, mesmo de setembro", async () => {
    const { task } = await mkTicket({
      status: "CLOSED",
      closedAt: new Date("2026-10-05T15:00:00Z"),
      closureReason: "REQUESTER_ACCEPTED",
    });
    await entry(task.id, "2026-09-11T13:00:00Z", HOUR);
    await entry(task.id, "2026-10-02T13:00:00Z", 2 * HOUR);

    expect(await linesOf(sept())).toHaveLength(0); // setembro: nada do chamado
    const octLines = await linesOf(oct());
    expect(octLines).toHaveLength(2);
    expect(octLines.every((l) => l.sourceType === "TICKET_TIME")).toBe(true);
    expect(octLines.reduce((s, l) => s + l.amountCents, 0)).toBe(
      3 * TICKET_RATE,
    );
    expect(octLines.every((l) => l.hourlyRateCents === TICKET_RATE)).toBe(true);
  });

  it("chamado não faturável encerrado permanece R$ 0 (hora contada)", async () => {
    const { task } = await mkTicket({
      status: "CLOSED",
      closedAt: new Date("2026-10-05T15:00:00Z"),
      billingKind: "NON_BILLABLE_OTHER",
    });
    await entry(task.id, "2026-10-02T13:00:00Z", HOUR);
    const [l] = await linesOf(oct());
    expect(l.billable).toBe(false);
    expect(l.amountCents).toBe(0);
    expect(l.workedSeconds).toBe(HOUR);
  });

  it("CLOSED sem closedAt não cobra e acusa o dado", async () => {
    const { task } = await mkTicket({ status: "CLOSED", closedAt: null });
    await entry(task.id, "2026-09-11T13:00:00Z", HOUR);
    const p = await previewBillingRun(scope, sept());
    expect(p.lines).toHaveLength(0);
    expect(p.warnings.excluded.map((w) => w.reason)).toEqual([
      "TICKET_CLOSED_WITHOUT_DATE",
    ]);
  });

  it("reabertura preserva o histórico: o que foi faturado fica; o novo cobra no novo encerramento", async () => {
    const { ticket, task } = await mkTicket({
      status: "CLOSED",
      closedAt: new Date("2026-10-05T15:00:00Z"),
      closureReason: "REQUESTER_ACCEPTED",
    });
    await entry(task.id, "2026-10-02T13:00:00Z", HOUR);
    const run1 = (await createBillingRun(scope, oct(), actor))!;
    await finalizeBillingRun(scope, run1.id, actor);
    expect(run1.ticketAmountCents).toBe(TICKET_RATE);

    // Reabre (closedAt some, status volta) e trabalha mais.
    await prisma.ticket.update({
      where: { id: ticket.id },
      data: { status: "OPEN", closedAt: null, closureReason: null },
    });
    await entry(task.id, "2026-10-20T13:00:00Z", HOUR);
    expect(
      (await previewBillingRun(scope, oct())).totals.totalAmountCents,
    ).toBe(0); // não encerrado: não cobra

    await prisma.ticket.update({
      where: { id: ticket.id },
      data: {
        status: "CLOSED",
        closedAt: new Date("2026-11-03T15:00:00Z"),
        closureReason: "REQUESTER_ACCEPTED",
      },
    });
    const novPreview = await previewBillingRun(scope, nov());
    expect(novPreview.lines).toHaveLength(1); // só a sessão nova
    expect(novPreview.totals.totalAmountCents).toBe(TICKET_RATE);
    // A sessão antiga continua no fechamento de outubro, uma vez só.
    const active = await prisma.billingLine.count({
      where: { billingRunId: run1.id, releasedAt: null },
    });
    expect(active).toBe(1);
  });
});

describe("F3.2 — taxa do projeto e precedência", () => {
  it("a taxa do projeto vale sobre a do colaborador (nunca substituída em silêncio)", async () => {
    await rate({ scope: "USER_SPACE", cents: USER_RATE, userId: fx.user });
    await entry(fx.taskProject, "2026-09-10T13:00:00Z", HOUR);
    const [l] = await linesOf(sept());
    expect(l.hourlyRateCents).toBe(PROJECT_RATE);
    expect(l.rateSource).toBe("PROJECT");
    expect(l.amountCents).toBe(PROJECT_RATE);
  });

  it("a taxa da tarefa vale sobre a do projeto", async () => {
    await rate({ scope: "TASK", cents: 1500, taskId: fx.taskProject });
    await entry(fx.taskProject, "2026-09-10T13:00:00Z", HOUR);
    const [l] = await linesOf(sept());
    expect(l.rateSource).toBe("TASK");
    expect(l.hourlyRateCents).toBe(1500);
  });

  it("sem taxa de projeto vigente, cai para o colaborador; sem nenhuma, NO_RATE (nunca R$ 0)", async () => {
    await prisma.billableRate.updateMany({
      where: { projectPlanId: fx.plan },
      data: { effectiveTo: new Date("2026-02-01T00:00:00Z") },
    });
    await entry(fx.taskProject, "2026-09-10T13:00:00Z", HOUR);
    const noUser = await previewBillingRun(scope, sept());
    expect(noUser.lines).toHaveLength(0);
    expect(noUser.warnings.excluded.map((w) => w.reason)).toEqual(["NO_RATE"]);

    await rate({ scope: "USER_SPACE", cents: USER_RATE, userId: fx.user });
    const [l] = await linesOf(sept());
    expect(l.rateSource).toBe("USER_SPACE");
    expect(l.hourlyRateCents).toBe(USER_RATE);
  });

  it("setBillableRate PROJECT grava a taxa e recusa projeto de outro espaço", async () => {
    const saved = await setBillableRate(
      {
        scope: "PROJECT",
        projectPlanId: fx.plan,
        billableCentsPerHour: 12345,
        effectiveFrom: new Date("2026-12-01T00:00:00Z"),
        space: SPACE,
      },
      fx.user,
    );
    created.rateIds.push(saved.id);
    expect(saved.scope).toBe("PROJECT");
    expect(saved.projectPlanId).toBe(fx.plan);

    await expect(
      setBillableRate(
        {
          scope: "PROJECT",
          projectPlanId: fx.plan,
          billableCentsPerHour: 100,
          effectiveFrom: new Date("2027-01-01T00:00:00Z"),
          space: "solar",
        },
        fx.user,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("o schema exige exatamente projectPlanId no escopo PROJECT", () => {
    const base = {
      scope: "PROJECT",
      billableCentsPerHour: 100,
      effectiveFrom: JAN,
    };
    expect(setBillableRateSchema.safeParse(base).success).toBe(false);
    expect(
      setBillableRateSchema.safeParse({ ...base, projectPlanId: "p1" }).success,
    ).toBe(true);
    expect(
      setBillableRateSchema.safeParse({
        ...base,
        projectPlanId: "p1",
        taskId: "t1",
      }).success,
    ).toBe(false);
  });
});

describe("F5.1 — hora de IA", () => {
  it("IA com origem confiável soma com a humana, pela taxa do projeto", async () => {
    await entry(fx.taskProject, "2026-09-10T13:00:00Z", HOUR);
    await entry(fx.taskProject, "2026-09-10T13:00:00Z", HOUR, {
      executor: "AI",
    });
    const p = await previewBillingRun(scope, sept());
    expect(p.lines).toHaveLength(2);
    expect(p.totals.projectSeconds).toBe(2 * HOUR);
    expect(p.totals.totalAmountCents).toBe(2 * PROJECT_RATE);
  });

  it("IA sem origem confiável fica fora, visível para revisão", async () => {
    await entry(fx.taskProject, "2026-09-10T13:00:00Z", HOUR, {
      executor: "AI",
      origin: null,
    });
    const p = await previewBillingRun(scope, sept());
    expect(p.lines).toHaveLength(0);
    expect(p.warnings.excluded.map((w) => w.reason)).toEqual([
      "AI_ORIGIN_UNTRUSTED",
    ]);
  });

  it("SYSTEM e MONITORING nunca são faturáveis", async () => {
    await entry(fx.taskProject, "2026-09-10T13:00:00Z", HOUR, {
      executor: "SYSTEM",
    });
    await entry(fx.taskProject, "2026-09-11T13:00:00Z", HOUR, {
      executor: "MONITORING",
    });
    const p = await previewBillingRun(scope, sept());
    expect(p.lines).toHaveLength(0);
    expect(p.warnings.excluded).toEqual([]);
  });

  it("IA em chamado encerrado usa a taxa congelada do chamado", async () => {
    const { task } = await mkTicket({
      status: "CLOSED",
      closedAt: new Date("2026-10-05T15:00:00Z"),
    });
    await entry(task.id, "2026-10-02T13:00:00Z", HOUR, { executor: "AI" });
    const [l] = await linesOf(oct());
    expect(l.sourceType).toBe("TICKET_TIME");
    expect(l.amountCents).toBe(TICKET_RATE);
  });
});

describe("F5.2 — tarefa sem vínculo", () => {
  it("avisa na prévia e, depois de vinculada, cobra pelas regras do projeto", async () => {
    const free = await mkTask({ title: "Sem vínculo" });
    await entry(free.id, "2026-09-12T13:00:00Z", HOUR);

    const before = await previewBillingRun(scope, sept());
    expect(before.lines).toHaveLength(0);
    expect(before.warnings.unlinked).toEqual({ count: 1, seconds: HOUR });

    const result = await linkTaskToWorkItem(
      free.id,
      { projectPlanId: fx.plan },
      { id: fx.user, name: "Admin" },
    );
    expect(result.projectPlanId).toBe(fx.plan);

    const after = await previewBillingRun(scope, sept());
    expect(after.lines).toHaveLength(1);
    expect(after.lines[0].amountCents).toBe(PROJECT_RATE);
    expect(after.warnings.unlinked).toEqual({ count: 0, seconds: 0 });

    // Trilha com antes/depois e nenhuma sessão criada.
    const ev = await prisma.userActivityEvent.findFirst({
      where: { entityId: free.id, type: "TASK_UPDATED" },
    });
    expect(JSON.stringify(ev?.changes)).toContain(fx.plan);
    expect(
      await prisma.taskTimeEntry.count({ where: { taskId: free.id } }),
    ).toBe(1);
  });

  it("nunca troca um vínculo existente", async () => {
    await expect(
      linkTaskToWorkItem(
        fx.taskProject,
        { projectPlanId: fx.plan },
        { id: fx.user },
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("recusa chamado encerrado, projeto de outro cliente e destino inexistente", async () => {
    const free = await mkTask({ clientId: fx.client });
    const closed = await mkTicket({ status: "CLOSED", closedAt: new Date() });
    await expect(
      linkTaskToWorkItem(
        free.id,
        { ticketId: closed.ticket.id },
        { id: fx.user },
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const otherPlan = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        name: "Projeto de outro cliente",
        clientId: fx.otherClient,
        startDate: new Date("2026-08-01T12:00:00Z"),
        endDate: new Date("2026-12-01T12:00:00Z"),
      },
    });
    created.plans.push(otherPlan.id);
    await expect(
      linkTaskToWorkItem(
        free.id,
        { projectPlanId: otherPlan.id },
        { id: fx.user },
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    await expect(
      linkTaskToWorkItem(
        free.id,
        { projectPlanId: "inexistente" },
        { id: fx.user },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("vínculos concorrentes: só um vence", async () => {
    const free = await mkTask();
    const second = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        name: "Projeto B",
        clientId: fx.client,
        startDate: new Date("2026-08-01T12:00:00Z"),
        endDate: new Date("2026-12-01T12:00:00Z"),
      },
    });
    created.plans.push(second.id);
    const results = await Promise.allSettled([
      linkTaskToWorkItem(free.id, { projectPlanId: fx.plan }, { id: fx.user }),
      linkTaskToWorkItem(
        free.id,
        { projectPlanId: second.id },
        { id: fx.user },
      ),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});

describe("F6.1 — conversão de chamado em projeto", () => {
  async function converted() {
    const { ticket, task } = await mkTicket({ status: "IN_PROGRESS" });
    const plan = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        name: "Projeto originado",
        clientId: fx.client,
        billingModel: "HOURLY",
        originTicketId: ticket.id,
        startDate: new Date("2026-08-01T12:00:00Z"),
        endDate: new Date("2026-12-01T12:00:00Z"),
      },
    });
    created.plans.push(plan.id);
    await rate({
      scope: "PROJECT",
      cents: PROJECT_RATE,
      projectPlanId: plan.id,
    });
    return { ticket, task, plan };
  }

  it("encerra como convertido; as horas passam a ser do projeto, pela data da sessão e taxa do projeto", async () => {
    const { ticket, task, plan } = await converted();
    await entry(task.id, "2026-09-11T13:00:00Z", 2 * HOUR);
    await entry(task.id, "2026-10-02T13:00:00Z", HOUR);

    // Antes: chamado em andamento, nada cobra.
    expect((await previewBillingRun(scope, sept())).lines).toHaveLength(0);

    const r = await convertTicketToProject({
      ticketId: ticket.id,
      space: SPACE,
      actorId: fx.user,
    });
    expect(r).toMatchObject({ outcome: "CONVERTED", projectPlanId: plan.id });
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("CLOSED");
    expect(row.closureReason).toBe("CONVERTED_TO_PROJECT");

    const sep = await linesOf(sept());
    expect(sep).toHaveLength(1);
    expect(sep[0]).toMatchObject({
      sourceType: "PROJECT_TIME",
      hourlyRateCents: PROJECT_RATE,
      amountCents: 2 * PROJECT_RATE,
      ticketId: ticket.id, // origem preservada
    });
    const octL = await linesOf(oct());
    expect(octL).toHaveLength(1);
    expect(octL[0].amountCents).toBe(PROJECT_RATE);
    // Nada como chamado.
    expect([...sep, ...octL].some((l) => l.sourceType === "TICKET_TIME")).toBe(
      false,
    );
  });

  it("é idempotente e recusa sem projeto de origem, outro cliente ou chamado já encerrado", async () => {
    const { ticket } = await converted();
    await convertTicketToProject({
      ticketId: ticket.id,
      space: SPACE,
      actorId: fx.user,
    });
    const again = await convertTicketToProject({
      ticketId: ticket.id,
      space: SPACE,
      actorId: fx.user,
    });
    expect(again.outcome).toBe("ALREADY_CONVERTED");

    const noPlan = await mkTicket({ status: "OPEN" });
    await expect(
      convertTicketToProject({
        ticketId: noPlan.ticket.id,
        space: SPACE,
        actorId: fx.user,
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    const wrong = await mkTicket({ status: "OPEN" });
    const plan = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        name: "Origem de outro cliente",
        clientId: fx.otherClient,
        originTicketId: wrong.ticket.id,
        startDate: new Date("2026-08-01T12:00:00Z"),
        endDate: new Date("2026-12-01T12:00:00Z"),
      },
    });
    created.plans.push(plan.id);
    await expect(
      convertTicketToProject({
        ticketId: wrong.ticket.id,
        space: SPACE,
        actorId: fx.user,
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    const done = await mkTicket({ status: "CLOSED", closedAt: new Date() });
    await expect(
      convertTicketToProject({
        ticketId: done.ticket.id,
        space: SPACE,
        actorId: fx.user,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("não cobra de novo a sessão já faturada (como chamado)", async () => {
    const { ticket, task } = await converted();
    const session = await entry(task.id, "2026-09-11T13:00:00Z", HOUR);
    const other = await entry(task.id, "2026-09-12T13:00:00Z", HOUR);
    // Faturamento anterior da sessão como TICKET_TIME (regra antiga).
    const run = await prisma.billingRun.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: fx.client,
        periodStartDate: "2026-08-01",
        periodEndDate: "2026-08-31",
        timezone: "America/Sao_Paulo",
        periodStart: new Date("2026-08-01T03:00:00Z"),
        periodEnd: new Date("2026-09-01T03:00:00Z"),
        status: "FINALIZED",
      },
    });
    await prisma.billingLine.create({
      data: {
        billingRunId: run.id,
        tenantId: TENANT,
        space: SPACE,
        clientId: fx.client,
        sourceType: "TICKET_TIME",
        sourceId: session.id,
        ticketId: ticket.id,
        description: "faturada antes",
        rateSource: "TICKET_TRIAGE",
        amountCents: TICKET_RATE,
        billable: true,
        sourceOccurredAt: session.startedAt,
      },
    });

    await convertTicketToProject({
      ticketId: ticket.id,
      space: SPACE,
      actorId: fx.user,
    });
    const p = await previewBillingRun(scope, sept());
    expect(p.lines.map((l) => l.sourceId)).toEqual([other.id]);
    expect(p.warnings.alreadyBilledCount).toBe(1);
  });

  it("o chamado convertido não reabre", async () => {
    const { ticket } = await converted();
    await convertTicketToProject({
      ticketId: ticket.id,
      space: SPACE,
      actorId: fx.user,
    });
    await expect(
      updateTicket(ticket.id, { status: "OPEN" }, fx.user),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("projeto de preço fechado: a hora sai com o motivo do projeto, nunca como chamado", async () => {
    const { ticket, task, plan } = await converted();
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { billingModel: "FIXED_PRICE" },
    });
    await entry(task.id, "2026-09-11T13:00:00Z", HOUR);
    await convertTicketToProject({
      ticketId: ticket.id,
      space: SPACE,
      actorId: fx.user,
    });
    const p = await previewBillingRun(scope, sept());
    expect(p.lines).toHaveLength(0);
    expect(p.warnings.excluded.map((w) => w.reason)).toEqual(["FIXED_PRICE"]);
  });

  it("conversões concorrentes: uma converte, a outra reconhece", async () => {
    const { ticket } = await converted();
    const results = await Promise.all([
      convertTicketToProject({
        ticketId: ticket.id,
        space: SPACE,
        actorId: fx.user,
      }),
      convertTicketToProject({
        ticketId: ticket.id,
        space: SPACE,
        actorId: fx.user,
      }),
    ]);
    expect(results.map((r) => r.outcome).sort()).toEqual([
      "ALREADY_CONVERTED",
      "CONVERTED",
    ]);
  });
});

describe("F4.2 — extrato ao cliente não revela a execução", () => {
  it("o extrato nunca traz executor, IA nem colaborador; texto livre com termo interno bloqueia o envio", async () => {
    await entry(fx.taskProject, "2026-09-10T13:00:00Z", HOUR);
    await entry(fx.taskProject, "2026-09-11T13:00:00Z", HOUR, {
      executor: "AI",
    });
    const run = (await createBillingRun(scope, sept(), actor))!;
    await finalizeBillingRun(scope, run.id, actor);

    const clean = await loadClientStatement(scope, run.id, "DETALHADO");
    expect(clean.internalTermHits).toEqual([]);
    // Total soma humana + IA, sem separar nem nomear.
    expect(clean.statement.summary.totalCents).toBe(2 * PROJECT_RATE);
    for (const hidden of ["Executora", "Agente", "executor", "HUMAN", "AI"]) {
      expect(clean.html).not.toContain(hidden);
    }

    await prisma.projectPlan.update({
      where: { id: fx.plan },
      data: { name: "Automação feita pelo agente de IA" },
    });
    const dirty = await loadClientStatement(scope, run.id, "DETALHADO");
    expect(dirty.internalTermHits.length).toBeGreaterThan(0);
  });
});
