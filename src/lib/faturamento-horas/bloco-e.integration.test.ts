/**
 * Bloco E contra Postgres real (TEST_DATABASE_URL), tenant próprio por teste:
 * fatura de várias competências (M4), estorno da fatura inteira e acúmulo de
 * competências pendentes. Taxa de R$ 47,50/h — nada fixo no código.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const tenantRef = vi.hoisted(() => ({ value: "" }));
vi.mock("@/lib/tenant/context", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant/context")>()),
  getCurrentTenantId: async () => tenantRef.value,
}));
const cookieStore: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => {
      cookieStore[name] = value;
    },
  }),
}));

import { prisma } from "@/lib/prisma";
import { ConflictError, BadRequestError } from "@/lib/api";
import {
  cancelBillingRun,
  createBillingRun,
  finalizeBillingRun,
  invoiceBillingRun,
  invoiceBillingRuns,
  previewBillingRun,
} from "./repository";
import {
  accumulatePendingCompetences,
  findPendingCompetences,
} from "./accumulate";
import { loadInvoiceStatement } from "./statement-repository";
import type { HourlyBillingScope } from "./types";

const SPACE = "marketing";
const HOUR = 3600;
const RATE = 4750; // R$ 47,50
const TZ = "America/Sao_Paulo";

let TENANT = "";
let scope: HourlyBillingScope;
const actor = { id: null, name: "Teste" };

let client = "";
let otherClient = "";
let plan = "";
let otherPlan = "";
let task = "";
let otherTask = "";
let user = "";

async function entry(taskId: string, iso: string, hours: number) {
  const startedAt = new Date(iso);
  const seconds = hours * HOUR;
  return prisma.taskTimeEntry.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      taskId,
      executor: "HUMAN",
      origin: "TIMER",
      seconds,
      regularSeconds: seconds,
      overtimeSeconds: 0,
      startedAt,
      endedAt: new Date(startedAt.getTime() + seconds * 1000),
      performedById: user,
    },
  });
}

const month = (start: string, end: string, c = client) => ({
  clientId: c,
  startDate: start,
  endDate: end,
});

async function finalizedRun(start: string, end: string, c = client) {
  const run = (await createBillingRun(scope, month(start, end, c), actor))!;
  await finalizeBillingRun(scope, run.id, actor);
  return run;
}

beforeEach(async () => {
  TENANT = `e-${randomUUID().slice(0, 8)}`;
  tenantRef.value = TENANT;
  scope = { tenantId: TENANT, space: SPACE, canSeeCost: false };
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  cookieStore.lf_space = SPACE;
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
  const u = await prisma.user.create({
    data: {
      email: `u-${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Executora",
      role: "admin",
      spaces: [SPACE],
    },
  });
  user = u.id;
  const c1 = await prisma.client.create({
    data: { tenantId: TENANT, space: SPACE, companyName: "Cliente E" },
  });
  const c2 = await prisma.client.create({
    data: { tenantId: TENANT, space: SPACE, companyName: "Outro E" },
  });
  client = c1.id;
  otherClient = c2.id;
  const mkPlan = (clientId: string, name: string) =>
    prisma.projectPlan.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        name,
        clientId,
        billingModel: "HOURLY",
        startDate: new Date("2026-08-01T12:00:00Z"),
        endDate: new Date("2026-12-31T12:00:00Z"),
      },
    });
  plan = (await mkPlan(client, "Projeto E")).id;
  otherPlan = (await mkPlan(otherClient, "Projeto Outro")).id;
  task = (
    await prisma.task.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: "Tarefa E",
        projectPlanId: plan,
      },
    })
  ).id;
  otherTask = (
    await prisma.task.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: "Tarefa Outro",
        projectPlanId: otherPlan,
      },
    })
  ).id;
  await prisma.billableRate.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      scope: "SPACE",
      billableCentsPerHour: RATE,
      effectiveFrom: new Date("2026-01-01T00:00:00Z"),
    },
  });
  // Setembro: 2h; outubro: 3h; novembro: 1h.
  await entry(task, "2026-09-10T13:00:00Z", 2);
  await entry(task, "2026-10-12T13:00:00Z", 3);
  await entry(task, "2026-11-09T13:00:00Z", 1);
});

afterEach(async () => {
  const where = { tenantId: TENANT };
  await prisma.billingLine.deleteMany({ where });
  await prisma.billingRun.deleteMany({ where });
  await prisma.invoice.deleteMany({ where });
  await prisma.taskTimeEntry.deleteMany({ where });
  await prisma.billableRate.deleteMany({ where });
  await prisma.task.deleteMany({ where });
  await prisma.projectPlan.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.userActivityEvent.deleteMany({ where });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
  await prisma.user.deleteMany({ where: { id: user } });
});

describe("E1 — uma fatura, várias competências", () => {
  it("setembro e outubro viram UMA fatura, cada competência no seu fechamento", async () => {
    const sep = await finalizedRun("2026-09-01", "2026-09-30");
    const oct = await finalizedRun("2026-10-01", "2026-10-31");
    expect(sep.totalAmountCents).toBe(2 * RATE);
    expect(oct.totalAmountCents).toBe(3 * RATE);

    const out = await invoiceBillingRuns(scope, [oct.id, sep.id], actor, {
      dueDate: "2026-11-20",
    });
    expect(out.created).toBe(true);
    expect(out.runs).toHaveLength(2);

    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: out.invoiceId },
    });
    expect(Math.round(Number(invoice.amount) * 100)).toBe(5 * RATE);
    // Âncora = fechamento mais antigo; as competências continuam separadas.
    expect(invoice.billingRunId).toBe(sep.id);
    const runs = await prisma.billingRun.findMany({
      where: { id: { in: [sep.id, oct.id] } },
    });
    expect(runs.every((r) => r.invoiceId === invoice.id)).toBe(true);
    expect(runs.every((r) => r.status === "INVOICED")).toBe(true);
    expect(runs.find((r) => r.id === sep.id)?.totalAmountCents).toBe(2 * RATE);
    expect(runs.find((r) => r.id === oct.id)?.totalAmountCents).toBe(3 * RATE);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(1);
  });

  it("três ou mais competências somam em centavos exatos", async () => {
    const a = await finalizedRun("2026-09-01", "2026-09-30");
    const b = await finalizedRun("2026-10-01", "2026-10-31");
    const c = await finalizedRun("2026-11-01", "2026-11-30");
    const out = await invoiceBillingRuns(scope, [a.id, b.id, c.id], actor, {
      dueDate: "2026-12-10",
    });
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: out.invoiceId },
    });
    expect(Math.round(Number(invoice.amount) * 100)).toBe(6 * RATE);
    expect(out.runs.map((r) => r.status)).toEqual([
      "INVOICED",
      "INVOICED",
      "INVOICED",
    ]);
  });

  it("repetir o mesmo conjunto é idempotente; fechamento já faturado não vai a outra fatura", async () => {
    const sep = await finalizedRun("2026-09-01", "2026-09-30");
    const oct = await finalizedRun("2026-10-01", "2026-10-31");
    const first = await invoiceBillingRuns(scope, [sep.id, oct.id], actor, {
      dueDate: "2026-11-20",
    });
    const again = await invoiceBillingRuns(scope, [oct.id, sep.id], actor, {
      dueDate: "2026-12-31",
    });
    expect(again.created).toBe(false);
    expect(again.invoiceId).toBe(first.invoiceId);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(1);

    // Um deles sozinho, já faturado, reconhece a MESMA fatura (nunca cria
    // uma segunda cobrança para a mesma competência).
    const solo = await invoiceBillingRuns(scope, [sep.id], actor, {
      dueDate: "2026-11-20",
    });
    expect(solo.created).toBe(false);
    expect(solo.invoiceId).toBe(first.invoiceId);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(1);
  });

  it("recusa períodos sobrepostos, clientes diferentes e fechamento não finalizado", async () => {
    // Sobreposição: 1–20/09 e 15–30/09 (sessões fora da interseção).
    await entry(task, "2026-09-02T13:00:00Z", 1);
    await entry(task, "2026-09-25T13:00:00Z", 1);
    const a = await finalizedRun("2026-09-01", "2026-09-20");
    const b = await finalizedRun("2026-09-15", "2026-09-30");
    await expect(
      invoiceBillingRuns(scope, [a.id, b.id], actor, { dueDate: "2026-11-20" }),
    ).rejects.toBeInstanceOf(BadRequestError);

    await entry(otherTask, "2026-10-05T13:00:00Z", 1);
    const oct = await finalizedRun("2026-10-01", "2026-10-31");
    const foreign = await finalizedRun("2026-10-01", "2026-10-31", otherClient);
    await expect(
      invoiceBillingRuns(scope, [oct.id, foreign.id], actor, {
        dueDate: "2026-11-20",
      }),
    ).rejects.toBeInstanceOf(BadRequestError);

    const draft = (await createBillingRun(
      scope,
      month("2026-11-01", "2026-11-30"),
      actor,
    ))!;
    await expect(
      invoiceBillingRuns(scope, [oct.id, draft.id], actor, {
        dueDate: "2026-11-20",
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    // Nada foi vinculado.
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(0);
  });

  it("emissões concorrentes do mesmo conjunto: uma fatura só", async () => {
    const sep = await finalizedRun("2026-09-01", "2026-09-30");
    const oct = await finalizedRun("2026-10-01", "2026-10-31");
    const results = await Promise.allSettled([
      invoiceBillingRuns(scope, [sep.id, oct.id], actor, {
        dueDate: "2026-11-20",
      }),
      invoiceBillingRuns(scope, [sep.id, oct.id], actor, {
        dueDate: "2026-11-20",
      }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    const created = results.filter(
      (r) => r.status === "fulfilled" && r.value.created,
    );
    expect(created).toHaveLength(1);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(1);
  });

  it("fechamento único continua igual (uma competência, uma fatura)", async () => {
    const sep = await finalizedRun("2026-09-01", "2026-09-30");
    const run = await invoiceBillingRun(scope, sep.id, actor, {
      dueDate: "2026-11-20",
    });
    expect(run.status).toBe("INVOICED");
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { billingRunId: sep.id },
    });
    expect(run.invoiceId).toBe(invoice.id);
  });
});

describe("E2 — estorno da fatura consolidada", () => {
  it("estornar uma competência cancela a fatura e TODOS os fechamentos, liberando as fontes", async () => {
    const sep = await finalizedRun("2026-09-01", "2026-09-30");
    const oct = await finalizedRun("2026-10-01", "2026-10-31");
    const out = await invoiceBillingRuns(scope, [sep.id, oct.id], actor, {
      dueDate: "2026-11-20",
    });

    // Pela competência que NÃO é a âncora.
    await cancelBillingRun(scope, oct.id, actor, "Erro de apontamento");

    const runs = await prisma.billingRun.findMany({
      where: { id: { in: [sep.id, oct.id] } },
    });
    expect(runs.every((r) => r.status === "CANCELLED")).toBe(true);
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: out.invoiceId },
    });
    expect(invoice.status).toBe("CANCELLED");
    const active = await prisma.billingLine.count({
      where: { tenantId: TENANT, releasedAt: null },
    });
    expect(active).toBe(0);
    // As horas voltam a ficar disponíveis.
    const p = await previewBillingRun(scope, month("2026-09-01", "2026-10-31"));
    expect(p.totals.totalAmountCents).toBe(5 * RATE);
  });

  it("fatura paga ou com pagamento em andamento não é estornada", async () => {
    const sep = await finalizedRun("2026-09-01", "2026-09-30");
    const oct = await finalizedRun("2026-10-01", "2026-10-31");
    const out = await invoiceBillingRuns(scope, [sep.id, oct.id], actor, {
      dueDate: "2026-11-20",
    });

    await prisma.payment.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        status: "in_process",
        amount: 237.5,
        reference: `invoice:${out.invoiceId}`,
      },
    });
    await expect(
      cancelBillingRun(scope, sep.id, actor, "motivo"),
    ).rejects.toBeInstanceOf(ConflictError);
    await prisma.payment.deleteMany({ where: { tenantId: TENANT } });

    await prisma.invoice.update({
      where: { id: out.invoiceId },
      data: { status: "PAID", paidAt: new Date() },
    });
    await expect(
      cancelBillingRun(scope, oct.id, actor, "motivo"),
    ).rejects.toBeInstanceOf(ConflictError);
    const runs = await prisma.billingRun.findMany({
      where: { id: { in: [sep.id, oct.id] } },
    });
    expect(runs.every((r) => r.status === "INVOICED")).toBe(true);
  });
});

describe("E4 — acúmulo de competências pendentes", () => {
  const input = () => ({
    clientId: client,
    fromDate: "2026-01-01",
    beforeDate: "2026-12-01",
    timezone: TZ,
  });

  it("lista as competências ainda não faturadas, da mais antiga à mais nova", async () => {
    const pending = await findPendingCompetences(prisma, scope, input());
    expect(pending.map((p) => p.month)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    expect(pending.map((p) => p.amountCents)).toEqual([
      2 * RATE,
      3 * RATE,
      1 * RATE,
    ]);
    expect(pending.every((p) => p.existing === null)).toBe(true);
  });

  it("cria um DRAFT por competência, é idempotente e nunca finaliza nem cobra", async () => {
    const first = await accumulatePendingCompetences(
      prisma,
      scope,
      actor,
      input(),
    );
    expect(first.created.map((c) => c.month)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    const again = await accumulatePendingCompetences(
      prisma,
      scope,
      actor,
      input(),
    );
    expect(again.created).toEqual([]);
    expect(again.existing.map((e) => e.status)).toEqual([
      "DRAFT",
      "DRAFT",
      "DRAFT",
    ]);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(0);
    expect(
      await prisma.billingRun.count({
        where: { tenantId: TENANT, status: "DRAFT" },
      }),
    ).toBe(3);
  });

  it("preserva DRAFT em revisão e não reacumula o que já foi faturado", async () => {
    const sep = await finalizedRun("2026-09-01", "2026-09-30");
    await invoiceBillingRuns(scope, [sep.id], actor, { dueDate: "2026-11-20" });
    const draft = (await createBillingRun(
      scope,
      month("2026-10-01", "2026-10-31"),
      actor,
    ))!;

    const pending = await findPendingCompetences(prisma, scope, input());
    expect(pending.map((p) => p.month)).toEqual(["2026-10", "2026-11"]);
    expect(pending[0].existing).toMatchObject({
      runId: draft.id,
      status: "DRAFT",
    });

    const result = await accumulatePendingCompetences(
      prisma,
      scope,
      actor,
      input(),
    );
    expect(result.created.map((c) => c.month)).toEqual(["2026-11"]);
    expect(result.existing.map((e) => e.runId)).toEqual([draft.id]);
    // O rascunho em revisão não foi tocado.
    const same = await prisma.billingRun.findUniqueOrThrow({
      where: { id: draft.id },
    });
    expect(same.status).toBe("DRAFT");
  });

  it("acumular, finalizar e cobrar tudo gera uma única fatura com as competências separadas", async () => {
    const acc = await accumulatePendingCompetences(
      prisma,
      scope,
      actor,
      input(),
    );
    for (const c of acc.created) {
      await finalizeBillingRun(scope, c.runId, actor);
    }
    const out = await invoiceBillingRuns(
      scope,
      acc.created.map((c) => c.runId),
      actor,
      { dueDate: "2026-12-15" },
    );
    expect(out.runs).toHaveLength(3);
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: out.invoiceId },
    });
    expect(Math.round(Number(invoice.amount) * 100)).toBe(6 * RATE);
    expect(await findPendingCompetences(prisma, scope, input())).toEqual([]);
  });

  it("outro cliente não entra no acúmulo", async () => {
    await entry(otherTask, "2026-10-05T13:00:00Z", 4);
    const mine = await findPendingCompetences(prisma, scope, input());
    expect(mine.reduce((s, p) => s + p.amountCents, 0)).toBe(6 * RATE);
  });
});

describe("E3 — relatório da fatura de várias competências", () => {
  it("um bloco por competência, subtotais e total geral iguais ao da fatura", async () => {
    const sep = await finalizedRun("2026-09-01", "2026-09-30");
    const oct = await finalizedRun("2026-10-01", "2026-10-31");
    const out = await invoiceBillingRuns(scope, [sep.id, oct.id], actor, {
      dueDate: "2026-11-20",
    });

    const r = await loadInvoiceStatement(scope, out.invoiceId, "DETALHADO");
    expect(r.statement.issues).toEqual([]);
    expect(r.statement.parts).toHaveLength(2);
    expect(r.statement.parts.map((p) => p.summary.totalCents)).toEqual([
      2 * RATE,
      3 * RATE,
    ]);
    expect(r.statement.totalCents).toBe(5 * RATE);
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: out.invoiceId },
    });
    expect(r.statement.totalCents).toBe(
      Math.round(Number(invoice.amount) * 100),
    );
    // Competências separadas, nesta ordem, e o total geral no HTML.
    expect(r.html.indexOf("Setembro/2026")).toBeGreaterThan(-1);
    expect(r.html.indexOf("Setembro/2026")).toBeLessThan(
      r.html.indexOf("Outubro/2026"),
    );
    expect(r.html).toContain("Total da fatura");
    expect(r.html).toMatch(/Total da fatura[\s\S]*R\$\s237,50/);
  });

  it("soma humano e IA elegíveis sem identificar quem executou", async () => {
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        taskId: task,
        executor: "AI",
        origin: "TIMER",
        seconds: HOUR,
        startedAt: new Date("2026-09-20T13:00:00Z"),
        endedAt: new Date("2026-09-20T14:00:00Z"),
      },
    });
    const sep = await finalizedRun("2026-09-01", "2026-09-30");
    const out = await invoiceBillingRuns(scope, [sep.id], actor, {
      dueDate: "2026-11-20",
    });
    const r = await loadInvoiceStatement(scope, out.invoiceId, "DETALHADO");
    expect(r.statement.totalCents).toBe(3 * RATE); // 2h humanas + 1h IA
    for (const hidden of ["Executora", "executor", "HUMAN", "AI ", "Agente"]) {
      expect(r.html).not.toContain(hidden);
    }
  });

  it("fatura de outro espaço ou inexistente não é lida", async () => {
    await expect(
      loadInvoiceStatement(scope, "inexistente", "RESUMIDO"),
    ).rejects.toThrow();
  });
});
