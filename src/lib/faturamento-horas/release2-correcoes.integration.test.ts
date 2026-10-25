/**
 * Correções da revisão do Opus na Release 2 (B1, B2, D1, D2, D3) contra
 * Postgres real, tenant próprio por teste. Taxa de R$ 47,50/h.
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
import { BadRequestError, ConflictError } from "@/lib/api";
import {
  cancelBillingRun,
  createBillingRun,
  finalizeBillingRun,
  invoiceBillingRuns,
} from "./repository";
import {
  accumulatePendingCompetences,
  findPendingCompetences,
} from "./accumulate";
import type { HourlyBillingScope } from "./types";
import {
  createInvoice,
  markPaid,
  postponeInvoice,
  softDeleteInvoice,
  updateInvoice,
} from "@/lib/financeiro/repository";
import { settleInvoiceFromApprovedPayment } from "@/lib/cobranca/repository";
import type { PaymentResult } from "@/lib/pagamentos/types";

const SPACE = "marketing";
const HOUR = 3600;
const RATE = 4750;
const TZ = "America/Sao_Paulo";

let TENANT = "";
let scope: HourlyBillingScope;
const actor = { id: null, name: "Teste" };
const FIN = () => ({ tenantId: TENANT, canSeeSensitive: true });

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

async function finalizedRun(start: string, end: string) {
  const run = (await createBillingRun(
    scope,
    { clientId: client, startDate: start, endDate: end },
    actor,
  ))!;
  await finalizeBillingRun(scope, run.id, actor);
  return run;
}

async function twoMonthInvoice() {
  const sep = await finalizedRun("2026-09-01", "2026-09-30");
  const oct = await finalizedRun("2026-10-01", "2026-10-31");
  const out = await invoiceBillingRuns(scope, [sep.id, oct.id], actor, {
    dueDate: "2026-11-20",
  });
  return { sep, oct, invoiceId: out.invoiceId };
}

async function plainInvoice(amount: number) {
  return createInvoice(
    {
      type: "RECEIVABLE",
      description: "Serviço avulso",
      amount,
      dueDate: "2026-11-20",
    },
    "owner-teste",
    SPACE,
    TENANT,
  );
}

beforeEach(async () => {
  TENANT = `r2-${randomUUID().slice(0, 8)}`;
  tenantRef.value = TENANT;
  scope = { tenantId: TENANT, space: SPACE, canSeeCost: false };
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  cookieStore.lf_space = SPACE;
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
  user = (
    await prisma.user.create({
      data: {
        email: `u-${randomUUID()}@exemplo.test`,
        password: "x",
        name: "Executora",
        role: "admin",
        spaces: [SPACE],
      },
    })
  ).id;
  client = (
    await prisma.client.create({
      data: { tenantId: TENANT, space: SPACE, companyName: "Cliente R2" },
    })
  ).id;
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      name: "Projeto R2",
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
});

afterEach(async () => {
  const where = { tenantId: TENANT };
  await prisma.invoiceReceipt.deleteMany({ where });
  await prisma.payment.deleteMany({ where });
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

describe("B1 — estorno não cancela fatura que já recebeu", () => {
  it("recusa com paidAmount > 0 e mantém fatura e fechamentos", async () => {
    const { sep, oct, invoiceId } = await twoMonthInvoice();
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { paidAmount: 47.5 },
    });
    await expect(
      cancelBillingRun(scope, oct.id, actor, "erro"),
    ).rejects.toBeInstanceOf(ConflictError);

    const inv = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
    });
    expect(inv.status).toBe("PENDING");
    expect(Number(inv.paidAmount)).toBe(47.5);
    const runs = await prisma.billingRun.findMany({
      where: { id: { in: [sep.id, oct.id] } },
    });
    expect(runs.every((r) => r.status === "INVOICED")).toBe(true);
    expect(
      await prisma.billingLine.count({
        where: { tenantId: TENANT, releasedAt: null },
      }),
    ).toBe(2);
  });

  it("recusa também quando só existe recebimento registrado", async () => {
    const { sep, invoiceId } = await twoMonthInvoice();
    await prisma.invoiceReceipt.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        invoiceId,
        amountCents: 4750,
        paidAt: new Date(),
        source: "MANUAL",
      },
    });
    await expect(
      cancelBillingRun(scope, sep.id, actor, "erro"),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } }))
        .status,
    ).toBe("PENDING");
  });

  it("sem recebimento, o estorno continua funcionando", async () => {
    const { oct, invoiceId } = await twoMonthInvoice();
    await cancelBillingRun(scope, oct.id, actor, "erro de apontamento");
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } }))
        .status,
    ).toBe("CANCELLED");
  });
});

describe("B2 — gateway integral nunca passa por cima de recebimento parcial", () => {
  async function approvedPayment(invoiceId: string, amount: number) {
    const externalId = `mp-${randomUUID()}`;
    const row = await prisma.payment.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        provider: "mercadopago",
        externalId,
        status: "approved",
        amount,
        currency: "BRL",
        reference: `invoice:${invoiceId}`,
      },
    });
    const result = {
      externalId,
      status: "approved",
      statusDetail: null,
      amount,
      paidAmount: amount,
      currency: "BRL",
      method: null,
      reference: `invoice${invoiceId}`,
      raw: {},
    } as unknown as PaymentResult;
    return { row, result };
  }

  it("claim atômico: parcial que entra DEPOIS da leitura impede a baixa integral", async () => {
    const inv = await plainInvoice(100);
    const { row, result } = await approvedPayment(inv.id, 100);

    // A função lê a fatura (paidAmount nulo); o parcial entra em seguida.
    // Intercepta SÓ a primeira leitura desta fatura e restaura em seguida.
    const delegate = prisma.invoice as unknown as {
      findUnique: (args: unknown) => Promise<unknown>;
    };
    const original = delegate.findUnique;
    let intercepted = false;
    delegate.findUnique = async function (args: unknown) {
      const snapshot = await original.call(delegate, args);
      if (!intercepted) {
        intercepted = true;
        await prisma.invoice.update({
          where: { id: inv.id },
          data: { paidAmount: 40 },
        });
      }
      return snapshot;
    };
    let settled: boolean;
    try {
      settled = await settleInvoiceFromApprovedPayment(row as never, result);
    } finally {
      delegate.findUnique = original;
    }
    expect(intercepted).toBe(true);
    expect(settled).toBe(false);
    const after = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(after.status).toBe("PENDING");
    expect(after.paymentId).toBeNull();
    expect(Number(after.paidAmount)).toBe(40);
    expect(
      await prisma.invoiceReceipt.count({ where: { invoiceId: inv.id } }),
    ).toBe(0);
    // O Payment aprovado foi preservado.
    expect(
      (await prisma.payment.findUniqueOrThrow({ where: { id: row.id } }))
        .status,
    ).toBe("approved");
  });

  it("parcial manual × baixa do gateway em paralelo: nunca os dois", async () => {
    for (let i = 0; i < 4; i++) {
      const inv = await plainInvoice(100);
      const { row, result } = await approvedPayment(inv.id, 100);
      await Promise.allSettled([
        markPaid(inv.id, FIN(), "owner-teste", {
          payment: { paidAt: "2026-10-20", paidAmount: 40 },
        }),
        settleInvoiceFromApprovedPayment(row as never, result),
      ]);
      const after = await prisma.invoice.findUniqueOrThrow({
        where: { id: inv.id },
      });
      const receipts = await prisma.invoiceReceipt.findMany({
        where: { invoiceId: inv.id },
      });
      const sum = receipts.reduce((s, r) => s + r.amountCents, 0);
      if (after.paymentId) {
        // Gateway venceu: quitada integralmente, sem parcial por cima.
        expect(after.status).toBe("PAID");
        expect(after.paidAmount).toBeNull();
        expect(receipts.map((r) => r.source)).toEqual(["GATEWAY"]);
        expect(sum).toBe(10000);
      } else {
        // Parcial venceu: segue PENDING com o parcial e UM recebimento.
        expect(after.status).toBe("PENDING");
        expect(Number(after.paidAmount)).toBe(40);
        expect(receipts.map((r) => r.source)).toEqual(["MANUAL"]);
        expect(sum).toBe(4000);
      }
    }
  });
});

describe("D1 — acúmulo com fromDate explícito", () => {
  const base = { clientId: "", beforeDate: "2026-12-01", timezone: TZ };

  it("só considera a partir de fromDate e devolve o recorte", async () => {
    const all = await findPendingCompetences(prisma, scope, {
      ...base,
      clientId: client,
      fromDate: "2026-01-01",
    });
    expect(all.map((p) => p.month)).toEqual(["2026-09", "2026-10"]);

    const cut = await findPendingCompetences(prisma, scope, {
      ...base,
      clientId: client,
      fromDate: "2026-10-01",
    });
    expect(cut.map((p) => p.month)).toEqual(["2026-10"]);

    const created = await accumulatePendingCompetences(prisma, scope, actor, {
      ...base,
      clientId: client,
      fromDate: "2026-10-01",
    });
    expect(created.created.map((c) => c.month)).toEqual(["2026-10"]);
    // Setembro ficou de fora: nada foi criado para ele.
    expect(
      await prisma.billingRun.count({
        where: { tenantId: TENANT, periodStartDate: "2026-09-01" },
      }),
    ).toBe(0);
  });

  it("recusa janela maior que 24 meses e intervalo invertido", async () => {
    await expect(
      findPendingCompetences(prisma, scope, {
        ...base,
        clientId: client,
        fromDate: "2000-01-01",
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
    await expect(
      findPendingCompetences(prisma, scope, {
        ...base,
        clientId: client,
        fromDate: "2026-12-01",
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("D2 — recebimento registrado trava adiar e reabrir", () => {
  it("adiar e PAID → PENDING são recusados, sem alterar nem apagar valores", async () => {
    const inv = await plainInvoice(100);
    await markPaid(inv.id, FIN(), "owner-teste", {
      payment: { paidAt: "2026-10-20", paidAmount: 100 },
    });
    const before = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(before.status).toBe("PAID");

    await expect(postponeInvoice(inv.id, FIN())).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(
      updateInvoice(inv.id, { status: "PENDING" }, FIN()),
    ).rejects.toBeInstanceOf(ConflictError);

    const after = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(after.status).toBe("PAID");
    expect(Number(after.paidAmount)).toBe(100);
    expect(after.dueDate.toISOString()).toBe(before.dueDate.toISOString());
    expect(
      await prisma.invoiceReceipt.count({ where: { invoiceId: inv.id } }),
    ).toBe(1);
  });

  it("fatura antiga SEM recebimento registrado continua adiável (histórico preservado)", async () => {
    const inv = await plainInvoice(100);
    await prisma.invoice.update({
      where: { id: inv.id },
      data: { status: "PAID", paidAt: new Date() },
    });
    const moved = await postponeInvoice(inv.id, FIN());
    expect(moved.status).toBe("PENDING");
  });
});

describe("D3 — fatura consolidada não é excluída", () => {
  it("soft delete recusado quando consolidatedIntoId está preenchido", async () => {
    const inv = await plainInvoice(100);
    await prisma.invoice.update({
      where: { id: inv.id },
      data: { status: "CANCELLED", consolidatedIntoId: "fatura-nova" },
    });
    await expect(softDeleteInvoice(inv.id, FIN())).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } }))
        .deletedAt,
    ).toBeNull();
  });

  it("fatura comum continua excluível", async () => {
    const inv = await plainInvoice(100);
    await softDeleteInvoice(inv.id, FIN());
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } }))
        .deletedAt,
    ).not.toBeNull();
  });
});
