/**
 * Consolidação aprovada de faturas (M7/M8) contra Postgres real, tenant
 * próprio por teste. Faturas nascem do fechamento por horas (taxa R$ 47,50).
 * A flag de emissão é injetada por teste: nada depende do ambiente.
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
vi.mock("@/lib/email/sender", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { prisma } from "@/lib/prisma";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/api";
import {
  createBillingRun,
  finalizeBillingRun,
  invoiceBillingRun,
} from "@/lib/faturamento-horas/repository";
import type { HourlyBillingScope } from "@/lib/faturamento-horas/types";
import { listPaymentsToReconcile } from "@/lib/pagamentos/reconcile";
import {
  approveConsolidation,
  executeConsolidation,
  previewConsolidation,
  proposeConsolidation,
  rejectConsolidation,
  revertConsolidation,
} from "./consolidation";
import { assertHumanFinanceAdmin } from "./consolidation-access";
import { invoiceConsolidationEnabled } from "./consolidation-rules";
import type { FinanceAccess } from "./authz";

const SPACE = "marketing";
const HOUR = 3600;
const RATE = 4750;
const ON = { INVOICE_CONSOLIDATION_ENABLED: "true" };

let TENANT = "";
let scope: HourlyBillingScope;
const actor = { id: null, name: "Teste" };
const admin = { id: "admin-teste", name: "Admin" };

let client = "";
let task = "";
let user = "";

async function entry(iso: string, hours: number) {
  const startedAt = new Date(iso);
  const seconds = hours * HOUR;
  await prisma.taskTimeEntry.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      taskId: task,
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

/** Fechamento do mês → fatura própria (uma competência, uma fatura). */
async function monthInvoice(start: string, end: string) {
  const run = (await createBillingRun(
    scope,
    { clientId: client, startDate: start, endDate: end },
    actor,
  ))!;
  await finalizeBillingRun(scope, run.id, actor);
  const done = await invoiceBillingRun(scope, run.id, actor, {
    dueDate: "2026-11-20",
  });
  return { runId: run.id, invoiceId: done.invoiceId as string };
}

let sep: { runId: string; invoiceId: string };
let oct: { runId: string; invoiceId: string };

const ids = () => [sep.invoiceId, oct.invoiceId];
const propose = () =>
  proposeConsolidation({ tenantId: TENANT, space: SPACE }, admin, {
    clientId: client,
    sourceInvoiceIds: ids(),
    dueDate: "2026-12-15",
  });
const S = () => ({ tenantId: TENANT, space: SPACE });

async function invoice(id: string) {
  return prisma.invoice.findUniqueOrThrow({ where: { id } });
}

beforeEach(async () => {
  TENANT = `cs-${randomUUID().slice(0, 8)}`;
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
  client = (
    await prisma.client.create({
      data: { tenantId: TENANT, space: SPACE, companyName: "Cliente Cons" },
    })
  ).id;
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      name: "Projeto Cons",
      clientId: client,
      billingModel: "HOURLY",
      startDate: new Date("2026-08-01T12:00:00Z"),
      endDate: new Date("2026-12-31T12:00:00Z"),
    },
  });
  task = (
    await prisma.task.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: "Tarefa",
        projectPlanId: plan.id,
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
  await entry("2026-09-10T13:00:00Z", 2);
  await entry("2026-10-12T13:00:00Z", 3);
  sep = await monthInvoice("2026-09-01", "2026-09-30");
  oct = await monthInvoice("2026-10-01", "2026-10-31");
});

afterEach(async () => {
  const where = { tenantId: TENANT };
  await prisma.invoiceReceipt.deleteMany({ where });
  await prisma.payment.deleteMany({ where });
  await prisma.invoiceConsolidation.deleteMany({ where });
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

describe("elegibilidade e proposta", () => {
  it("a flag de emissão só liga com INVOICE_CONSOLIDATION_ENABLED=true", () => {
    expect(invoiceConsolidationEnabled({})).toBe(false);
    expect(
      invoiceConsolidationEnabled({ INVOICE_CONSOLIDATION_ENABLED: "yes" }),
    ).toBe(false);
    expect(invoiceConsolidationEnabled(ON)).toBe(true);
  });

  it("prévia: duas faturas abertas são elegíveis e somam em centavos", async () => {
    const p = await previewConsolidation(S(), {
      clientId: client,
      sourceInvoiceIds: ids(),
    });
    expect(p.eligible.sort()).toEqual(ids().sort());
    expect(p.ineligible).toEqual([]);
    expect(p.totalCents).toBe(5 * RATE);
  });

  it("fatura paga, parcial, cancelada, de outro cliente ou inexistente fica de fora, com motivo", async () => {
    await prisma.invoice.update({
      where: { id: sep.invoiceId },
      data: { status: "PAID", paidAt: new Date() },
    });
    await prisma.invoice.update({
      where: { id: oct.invoiceId },
      data: { paidAmount: 47.5 },
    });
    const p = await previewConsolidation(S(), {
      clientId: client,
      sourceInvoiceIds: [...ids(), "nao-existe"],
    });
    const reasons = Object.fromEntries(
      p.ineligible.map((i) => [i.invoiceId, i.reason]),
    );
    expect(reasons[sep.invoiceId]).toBe("NOT_PENDING");
    expect(reasons[oct.invoiceId]).toBe("PARTIALLY_PAID");
    expect(reasons["nao-existe"]).toBe("NOT_FOUND");
    expect(p.eligible).toEqual([]);
  });

  it("propor NÃO altera nenhuma fatura; uma segunda proposta aberta é recusada", async () => {
    const c = await propose();
    expect(c.status).toBe("PENDING_APPROVAL");
    expect(c.totalCents).toBe(5 * RATE);
    for (const id of ids()) {
      const inv = await invoice(id);
      expect(inv.status).toBe("PENDING");
      expect(inv.consolidatedIntoId).toBeNull();
    }
    await expect(propose()).rejects.toBeInstanceOf(ConflictError);
  });

  it("proposta com fatura parcialmente paga é recusada (fora desta fase)", async () => {
    await prisma.invoice.update({
      where: { id: oct.invoiceId },
      data: { paidAmount: 10 },
    });
    await expect(propose()).rejects.toBeInstanceOf(ConflictError);
    expect(
      await prisma.invoiceConsolidation.count({ where: { tenantId: TENANT } }),
    ).toBe(0);
  });
});

describe("aprovar, rejeitar e emitir", () => {
  it("rejeitar não modifica nenhuma fatura", async () => {
    const c = await propose();
    const rejected = await rejectConsolidation(S(), admin, c.id, "não é agora");
    expect(rejected.status).toBe("REJECTED");
    for (const id of ids()) {
      expect((await invoice(id)).status).toBe("PENDING");
    }
    // Rejeitada libera nova proposta.
    expect((await propose()).status).toBe("PENDING_APPROVAL");
  });

  it("aprovar não emite; emitir com a flag desligada não altera nada", async () => {
    const c = await propose();
    const approved = await approveConsolidation(S(), admin, c.id);
    expect(approved.outcome).toBe("APPROVED");
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(2);

    await expect(
      executeConsolidation(S(), admin, c.id, {}),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(2);
    for (const id of ids()) {
      expect((await invoice(id)).status).toBe("PENDING");
    }
  });

  it("emitir exige proposta aprovada (pendente de aprovação não emite)", async () => {
    const c = await propose();
    await expect(
      executeConsolidation(S(), admin, c.id, ON),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("emissão: uma fatura nova com o total; origens deixam de ser exigíveis; histórico preservado", async () => {
    const c = await propose();
    await approveConsolidation(S(), admin, c.id);
    const out = await executeConsolidation(S(), admin, c.id, ON);
    expect(out.outcome).toBe("EXECUTED");
    if (out.outcome !== "EXECUTED") return;

    const created = await invoice(out.invoiceId);
    expect(created.status).toBe("PENDING");
    expect(Math.round(Number(created.amount) * 100)).toBe(5 * RATE);
    expect(created.billingRunId).toBe(sep.runId); // âncora: o mais antigo

    for (const id of ids()) {
      const src = await invoice(id);
      expect(src.status).toBe("CANCELLED");
      expect(src.consolidatedIntoId).toBe(created.id);
      expect(src.cancelReason).toContain(created.id);
    }
    // Uma única cobrança exigível para a dívida.
    const open = await prisma.invoice.count({
      where: { tenantId: TENANT, status: "PENDING" },
    });
    expect(open).toBe(1);
    // Fechamentos reapontados, cada competência com o seu.
    const runs = await prisma.billingRun.findMany({
      where: { id: { in: [sep.runId, oct.runId] } },
    });
    expect(runs.every((r) => r.invoiceId === created.id)).toBe(true);
    expect(runs.every((r) => r.status === "INVOICED")).toBe(true);

    const row = await prisma.invoiceConsolidation.findUniqueOrThrow({
      where: { id: c.id },
    });
    expect(row.status).toBe("EXECUTED");
    expect(row.resultInvoiceId).toBe(created.id);
  });

  it("emitir de novo é idempotente (mesma fatura, sem segunda cobrança)", async () => {
    const c = await propose();
    await approveConsolidation(S(), admin, c.id);
    const first = await executeConsolidation(S(), admin, c.id, ON);
    const again = await executeConsolidation(S(), admin, c.id, ON);
    expect(again.outcome).toBe("ALREADY_EXECUTED");
    if (first.outcome === "EXECUTED" && again.outcome === "ALREADY_EXECUTED") {
      expect(again.invoiceId).toBe(first.invoiceId);
    }
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(3);
  });

  it("emissões concorrentes: uma fatura só", async () => {
    const c = await propose();
    await approveConsolidation(S(), admin, c.id);
    const results = await Promise.all([
      executeConsolidation(S(), admin, c.id, ON),
      executeConsolidation(S(), admin, c.id, ON),
    ]);
    expect(results.map((r) => r.outcome).sort()).toEqual([
      "ALREADY_EXECUTED",
      "EXECUTED",
    ]);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(3);
    expect(
      await prisma.invoice.count({
        where: { tenantId: TENANT, status: "PENDING" },
      }),
    ).toBe(1);
  });
});

describe("a aprovação não sobrevive a mudança do estado financeiro", () => {
  it("fatura paga depois da proposta: aprovar expira", async () => {
    const c = await propose();
    await prisma.invoice.update({
      where: { id: sep.invoiceId },
      data: { status: "PAID", paidAt: new Date() },
    });
    const r = await approveConsolidation(S(), admin, c.id);
    expect(r.outcome).toBe("EXPIRED");
    const row = await prisma.invoiceConsolidation.findUniqueOrThrow({
      where: { id: c.id },
    });
    expect(row.status).toBe("EXPIRED");
    expect((await invoice(oct.invoiceId)).status).toBe("PENDING");
  });

  it("pagamento parcial depois da aprovação: emitir expira e NADA muda", async () => {
    const c = await propose();
    await approveConsolidation(S(), admin, c.id);
    await prisma.invoice.update({
      where: { id: oct.invoiceId },
      data: { paidAmount: 20 },
    });
    const r = await executeConsolidation(S(), admin, c.id, ON);
    expect(r.outcome).toBe("EXPIRED");
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(2);
    expect((await invoice(sep.invoiceId)).consolidatedIntoId).toBeNull();
  });

  it("pagamento em andamento no gateway impede a emissão", async () => {
    const c = await propose();
    await approveConsolidation(S(), admin, c.id);
    await prisma.payment.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        provider: "mercadopago",
        externalId: `mp-${randomUUID()}`,
        status: "in_process",
        amount: 95,
        reference: `invoice:${sep.invoiceId}`,
      },
    });
    const r = await executeConsolidation(S(), admin, c.id, ON);
    expect(r.outcome).toBe("EXPIRED");
    expect((await invoice(sep.invoiceId)).status).toBe("PENDING");
  });

  it("editar valor/vencimento da origem depois da proposta expira a aprovação", async () => {
    const c = await propose();
    await prisma.invoice.update({
      where: { id: oct.invoiceId },
      data: { dueDate: new Date("2027-01-10T12:00:00Z") },
    });
    expect((await approveConsolidation(S(), admin, c.id)).outcome).toBe(
      "EXPIRED",
    );
  });
});

describe("pagamento tardio e reversão", () => {
  it("pagamento aprovado numa fatura consolidada nunca é descartado: entra em 'a conciliar'", async () => {
    const c = await propose();
    await approveConsolidation(S(), admin, c.id);
    await executeConsolidation(S(), admin, c.id, ON);
    await prisma.payment.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        provider: "mercadopago",
        externalId: `mp-${randomUUID()}`,
        status: "approved",
        amount: 95,
        reference: `invoice:${sep.invoiceId}`,
      },
    });
    const items = await listPaymentsToReconcile({
      tenantId: TENANT,
      space: SPACE,
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "APPROVED_NOT_APPLIED",
      invoiceStatus: "CANCELLED",
      amountCents: 9500,
    });
  });

  it("reverter restaura as origens, cancela a consolidada e devolve os fechamentos", async () => {
    const c = await propose();
    await approveConsolidation(S(), admin, c.id);
    const out = await executeConsolidation(S(), admin, c.id, ON);
    if (out.outcome !== "EXECUTED") throw new Error("emissão");
    const back = await revertConsolidation(S(), admin, c.id, "Erro de seleção");
    expect(back.revertedAt).not.toBeNull();

    expect((await invoice(out.invoiceId)).status).toBe("CANCELLED");
    for (const [inv, runId] of [
      [sep.invoiceId, sep.runId],
      [oct.invoiceId, oct.runId],
    ] as const) {
      const src = await invoice(inv);
      expect(src.status).toBe("PENDING");
      expect(src.consolidatedIntoId).toBeNull();
      expect(src.billingRunId).toBe(runId);
      const run = await prisma.billingRun.findUniqueOrThrow({
        where: { id: runId },
      });
      expect(run.invoiceId).toBe(inv);
    }
    // Reverter de novo é recusado.
    await expect(
      revertConsolidation(S(), admin, c.id, "outra vez"),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("com recebimento na fatura consolidada, a reversão é recusada", async () => {
    const c = await propose();
    await approveConsolidation(S(), admin, c.id);
    const out = await executeConsolidation(S(), admin, c.id, ON);
    if (out.outcome !== "EXECUTED") throw new Error("emissão");
    await prisma.invoice.update({
      where: { id: out.invoiceId },
      data: { paidAmount: 50 },
    });
    await expect(
      revertConsolidation(S(), admin, c.id, "tentativa"),
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await invoice(out.invoiceId)).status).toBe("PENDING");
  });
});

describe("permissões e isolamento", () => {
  const access = (over: Record<string, unknown>) =>
    ({
      user: { id: "u", role: "admin", via: "session", ...over },
      owner: false,
      master: false,
    }) as unknown as FinanceAccess;

  it("chave de agente e colaborador não aprovam nem emitem", () => {
    expect(() => assertHumanFinanceAdmin(access({ via: "api-key" }))).toThrow(
      ForbiddenError,
    );
    expect(() =>
      assertHumanFinanceAdmin(access({ role: "colaborador" })),
    ).toThrow(ForbiddenError);
    expect(() => assertHumanFinanceAdmin(access({}))).not.toThrow();
  });

  it("outro tenant ou espaço não enxerga nem decide a proposta", async () => {
    const c = await propose();
    await expect(
      approveConsolidation({ tenantId: "outro", space: SPACE }, admin, c.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      rejectConsolidation({ tenantId: TENANT, space: "solar" }, admin, c.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(
      (
        await prisma.invoiceConsolidation.findUniqueOrThrow({
          where: { id: c.id },
        })
      ).status,
    ).toBe("PENDING_APPROVAL");
  });
});
