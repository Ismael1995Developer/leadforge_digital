/**
 * Cancelamento, proteção, diagnóstico e visão da recorrência (PR 4C.2) contra
 * o Postgres de teste, dirigidos pelo ciclo de vida de verdade
 * (`reconcileDealLifecycle`). Relógio injetado; SMTP e gateway SEMPRE mockados
 * — nenhuma chamada real ao Mercado Pago.
 *
 * Linha do tempo base (a mesma do 4C.1): 1ª cobrança vence 23/10 (âncora) e é
 * paga em 22/10; a de novembro vence 23/11 e nasce em 16/11.
 */

import { randomUUID } from "crypto";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...real,
    sendEmail: vi.fn().mockResolvedValue({ success: true, messageId: "m" }),
  };
});
// Gateway: só o cancelamento é exercitado, e nunca de verdade.
vi.mock("@backend/lib/pagamentos", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/pagamentos")>();
  return {
    ...actual,
    gateway: { ...actual.gateway, cancelPayment: vi.fn() },
  };
});

import type { SitePackageBillingPeriod } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import { gateway } from "@backend/lib/pagamentos";
import {
  softDeleteInvoice,
  updateInvoice,
} from "@backend/lib/financeiro/repository";
import {
  reconcileDealLifecycle,
  resolveLifecyclePipeline,
  type LifecycleContext,
} from "./repository";
import { LIFECYCLE_PIPELINE_STAGES } from "./types";
import { setLifecycleRecurrenceEnabledForTest } from "./recorrencia-flag";
import { LIFECYCLE_CANCEL_REASON } from "./recorrencia-cancelamento";
import { diagnoseLifecycleRecurrence } from "./recorrencia-diagnostico";
import { getClientRecurrenceView } from "./recorrencia-view";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing" as const;
const TZ = "America/Sao_Paulo";
const DAY = 86_400_000;
const TRIAL_END = new Date("2026-10-20T16:00:00Z");
const T0 = new Date("2026-10-20T17:00:00Z");
const PAID_AT = new Date("2026-10-22T15:00:00Z");
const iso = (day: string, hour = 12) => new Date(`${day}T${hour}:00:00Z`);

const cancelPayment = vi.mocked(gateway.cancelPayment);

const created = {
  clientIds: [] as string[],
  dealIds: [] as string[],
  packageIds: [] as string[],
  paymentIds: [] as string[],
};

beforeAll(async () => {
  requireTestDatabaseUrl();
  const trial = await findUniqueActiveStageBySlug(
    TENANT,
    SPACE,
    "teste_7_dias",
  );
  const pipelineId =
    trial?.pipelineId ??
    (
      await prisma.pipeline.create({
        data: {
          tenantId: TENANT,
          space: SPACE,
          name: "Aquisição Digital",
          isDefault: false,
          order: 99,
        },
      })
    ).id;
  for (const stage of LIFECYCLE_PIPELINE_STAGES) {
    const exists = await prisma.pipelineStage.findFirst({
      where: { pipelineId, slug: stage.slug },
    });
    if (!exists) {
      await prisma.pipelineStage.create({
        data: {
          pipelineId,
          name: stage.name,
          slug: stage.slug,
          category: stage.category,
          order: stage.order,
        },
      });
    }
  }
});

beforeEach(() => {
  setLifecycleRecurrenceEnabledForTest(true);
  cancelPayment.mockReset();
});

afterEach(async () => {
  setLifecycleRecurrenceEnabledForTest(undefined);
  const { clientIds, dealIds, packageIds, paymentIds } = created;
  const invoiceIds = (
    await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((inv) => inv.id);
  await prisma.payment.deleteMany({
    where: {
      OR: [
        { id: { in: paymentIds } },
        { reference: { in: invoiceIds.map((id) => `invoice:${id}`) } },
      ],
    },
  });
  await prisma.emailDeliveryQueue.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [{ dealId: { in: dealIds } }, { invoiceId: { in: invoiceIds } }],
    },
  });
  await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  await prisma.sitePackage.deleteMany({ where: { id: { in: packageIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  for (const key of Object.keys(created) as (keyof typeof created)[]) {
    created[key].length = 0;
  }
});

async function context(now: Date): Promise<LifecycleContext> {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  if (!pipeline) throw new Error("pipeline do ciclo ausente no banco de teste");
  return { tenantId: TENANT, space: SPACE, now, timeZone: TZ, pipeline };
}
const reconcile = async (dealId: string, now: Date) =>
  reconcileDealLifecycle(dealId, await context(now));

async function fixture(period: SitePackageBillingPeriod = "MONTHLY") {
  const suffix = randomUUID();
  const sitePackage = await prisma.sitePackage.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      category: "WHATSAPP_IA",
      name: `Plano 4C2 ${suffix}`,
      slug: `plano-4c2-${suffix}`,
      ctaLabel: "Testar",
      pricePeriod: period,
      priceOverride: 197,
    },
  });
  created.packageIds.push(sitePackage.id);
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente 4C2 ${suffix}`,
      email: `cliente-4c2-${suffix}@example.com`,
      status: "LEAD",
    },
  });
  created.clientIds.push(client.id);
  const pipeline = await resolveLifecyclePipeline(SPACE);
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `Teste ${suffix}`,
      clientId: client.id,
      pipelineId: pipeline!.pipelineId,
      stageId: pipeline!.stageBySlug.get("teste_7_dias")!.id,
      stage: "NEGOTIATION",
      estimatedValue: 197,
      sitePackageId: sitePackage.id,
      trialStartedAt: new Date(TRIAL_END.getTime() - 7 * DAY),
      trialEndsAt: TRIAL_END,
    },
  });
  created.dealIds.push(deal.id);
  return { client, deal, sitePackage };
}

const pay = (invoiceId: string, paidAt: Date) =>
  prisma.invoice.update({
    where: { id: invoiceId },
    data: { status: "PAID", paidAt },
  });

/** 1ª cobrança paga + série criada + fatura de novembro gerada (PENDING). */
async function withNovemberInvoice(
  period: SitePackageBillingPeriod = "MONTHLY",
) {
  const fx = await fixture(period);
  await reconcile(fx.deal.id, T0);
  const first = await prisma.invoice.findFirstOrThrow({
    where: { clientId: fx.client.id },
  });
  await pay(first.id, PAID_AT);
  await reconcile(fx.deal.id, PAID_AT);
  await reconcile(fx.deal.id, iso("2026-11-16"));
  const rows = await seriesOf(fx.client.id);
  expect(rows).toHaveLength(2);
  return { ...fx, seed: rows[0], november: rows[1] };
}

const seriesOf = (clientId: string) =>
  prisma.invoice.findMany({ where: { clientId }, orderBy: { dueDate: "asc" } });
const events = (dealId: string, type: string) =>
  prisma.commercialFlowEvent.findMany({ where: { dealId, type } });
const cancelClient = (clientId: string) =>
  prisma.client.update({
    where: { id: clientId },
    data: { status: "CANCELLED" },
  });

describe("cancelamento do cliente", () => {
  it("cancela a futura PENDING, preserva a PAID e grava motivo, data e trilha", async () => {
    const { client, deal, seed, november } = await withNovemberInvoice();
    await cancelClient(client.id);

    await reconcile(deal.id, iso("2026-11-17"));

    const after = await prisma.invoice.findUniqueOrThrow({
      where: { id: november.id },
    });
    expect(after).toMatchObject({
      status: "CANCELLED",
      cancelReason: LIFECYCLE_CANCEL_REASON,
      deletedAt: null,
    });
    expect(after.cancelledAt?.toISOString()).toBe(
      iso("2026-11-17").toISOString(),
    );
    // A paga não é tocada.
    const paid = await prisma.invoice.findUniqueOrThrow({
      where: { id: seed.id },
    });
    expect(paid).toMatchObject({ status: "PAID", cancelReason: null });
    expect(paid.paidAt?.toISOString()).toBe(PAID_AT.toISOString());

    expect(
      await events(deal.id, "lifecycle.recurrence_invoice_cancelled"),
    ).toHaveLength(1);
    expect(
      await events(deal.id, "lifecycle.recurrence_cancelled"),
    ).toHaveLength(1);
  });

  it("idempotente: repetir e rodar em paralelo não cancela nem registra de novo", async () => {
    const { client, deal } = await withNovemberInvoice();
    await cancelClient(client.id);

    await Promise.all([
      reconcile(deal.id, iso("2026-11-17")),
      reconcile(deal.id, iso("2026-11-17")),
    ]);
    await reconcile(deal.id, iso("2026-11-18"));
    await reconcile(deal.id, iso("2026-11-19"));

    expect(
      await events(deal.id, "lifecycle.recurrence_invoice_cancelled"),
    ).toHaveLength(1);
    expect(
      await events(deal.id, "lifecycle.recurrence_cancelled"),
    ).toHaveLength(1);
    expect(
      (await seriesOf(client.id)).filter((i) => i.status === "CANCELLED"),
    ).toHaveLength(1);
  });

  it("a vencida continua como dívida (PENDING) e a série encerra mesmo assim", async () => {
    const { client, deal, november } = await withNovemberInvoice();
    await cancelClient(client.id);

    // Dezembro: novembro venceu há 12 dias.
    await reconcile(deal.id, iso("2026-12-05"));

    const overdue = await prisma.invoice.findUniqueOrThrow({
      where: { id: november.id },
    });
    expect(overdue).toMatchObject({ status: "PENDING", cancelReason: null });
    expect(
      await events(deal.id, "lifecycle.recurrence_cancelled"),
    ).toHaveLength(1);
    expect(
      await events(deal.id, "lifecycle.recurrence_invoice_cancelled"),
    ).toEqual([]);
  });

  it("pagamento parcial é preservado como está", async () => {
    const { client, deal, november } = await withNovemberInvoice();
    await prisma.invoice.update({
      where: { id: november.id },
      data: { paidAmount: 100 },
    });
    await cancelClient(client.id);

    await reconcile(deal.id, iso("2026-11-17"));

    const row = await prisma.invoice.findUniqueOrThrow({
      where: { id: november.id },
    });
    expect(row.status).toBe("PENDING");
    expect(row.paidAmount?.toString()).toBe("100");
  });

  it("pagamento que entrou antes do cancelamento prevalece: PAID nunca é cancelada", async () => {
    const { client, deal, november } = await withNovemberInvoice();
    await pay(november.id, iso("2026-11-16", 18));
    await cancelClient(client.id);

    await reconcile(deal.id, iso("2026-11-17"));

    const row = await prisma.invoice.findUniqueOrThrow({
      where: { id: november.id },
    });
    expect(row).toMatchObject({ status: "PAID", cancelReason: null });
    expect(
      await events(deal.id, "lifecycle.recurrence_invoice_cancelled"),
    ).toEqual([]);
  });

  it("cancela mesmo com a trava desligada (parar de cobrar não depende do interruptor)", async () => {
    const { client, deal, november } = await withNovemberInvoice();
    await cancelClient(client.id);
    setLifecycleRecurrenceEnabledForTest(false);

    await reconcile(deal.id, iso("2026-11-17"));

    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: november.id } }))
        .status,
    ).toBe("CANCELLED");
  });

  it("não mexe na série de outro cliente", async () => {
    const a = await withNovemberInvoice();
    const b = await withNovemberInvoice();
    await cancelClient(a.client.id);

    await reconcile(a.deal.id, iso("2026-11-17"));

    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: b.november.id } }))
        .status,
    ).toBe("PENDING");
  });

  it("reativar o cliente NÃO recria os períodos cancelados nem retoma a série", async () => {
    const { client, deal } = await withNovemberInvoice();
    await cancelClient(client.id);
    await reconcile(deal.id, iso("2026-11-17"));

    await prisma.client.update({
      where: { id: client.id },
      data: { status: "ACTIVE" },
    });
    await reconcile(deal.id, iso("2026-12-16"));
    await reconcile(deal.id, iso("2027-01-16"));

    expect(await seriesOf(client.id)).toHaveLength(2);
  });
});

describe("gateway (Mercado Pago)", () => {
  async function openPixFor(invoiceId: string, externalId = "mp-order-1") {
    const payment = await prisma.payment.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        provider: "mercadopago",
        externalId: `${externalId}-${randomUUID()}`,
        status: "pending",
        amount: 197,
        reference: `invoice:${invoiceId}`,
      },
    });
    created.paymentIds.push(payment.id);
    return payment;
  }

  it("cancela o Pix aberto da fatura cancelada, uma vez, e reflete no Payment local", async () => {
    const { client, deal, november } = await withNovemberInvoice();
    const payment = await openPixFor(november.id);
    cancelPayment.mockResolvedValue({
      externalId: payment.externalId!,
      status: "cancelled",
    } as never);
    await cancelClient(client.id);

    await reconcile(deal.id, iso("2026-11-17"));
    await reconcile(deal.id, iso("2026-11-18"));

    expect(cancelPayment).toHaveBeenCalledTimes(1);
    expect(cancelPayment).toHaveBeenCalledWith(payment.externalId);
    const row = await prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    expect(row.status).toBe("cancelled");
  });

  it("falha do gateway não desfaz a fatura, fica registrada e é reconciliada depois", async () => {
    const { client, deal, november } = await withNovemberInvoice();
    const payment = await openPixFor(november.id);
    cancelPayment.mockRejectedValueOnce(new Error("provedor indisponível"));
    cancelPayment.mockResolvedValue({
      externalId: payment.externalId!,
      status: "cancelled",
    } as never);
    await cancelClient(client.id);

    await reconcile(deal.id, iso("2026-11-17"));

    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: november.id } }))
        .status,
    ).toBe("CANCELLED");
    expect(
      (await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } }))
        .status,
    ).toBe("pending");
    const failed = await prisma.commercialFlowEvent.findMany({
      where: { invoiceId: november.id, type: "billing.cancel_failed" },
    });
    expect(failed).toHaveLength(1);
    // Nunca expõe token/payload cru na trilha.
    expect(failed[0].message).not.toMatch(/Bearer|APP_USR|access_token/i);

    // Próxima rodada do ciclo repete e limpa o gateway.
    await reconcile(deal.id, iso("2026-11-18"));
    expect(cancelPayment).toHaveBeenCalledTimes(2);
    expect(
      (await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } }))
        .status,
    ).toBe("cancelled");
  });

  it("pagamento já aprovado não é cancelado no gateway", async () => {
    const { client, deal, november } = await withNovemberInvoice();
    const approved = await prisma.payment.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        provider: "mercadopago",
        externalId: `mp-approved-${randomUUID()}`,
        status: "approved",
        amount: 197,
        reference: `invoice:${november.id}`,
      },
    });
    created.paymentIds.push(approved.id);
    await cancelClient(client.id);

    await reconcile(deal.id, iso("2026-11-17"));

    expect(cancelPayment).not.toHaveBeenCalled();
  });
});

describe("proteção da série", () => {
  const scope = { tenantId: TENANT, canSeeSensitive: true } as Parameters<
    typeof updateInvoice
  >[2];

  it("excluir uma fatura da série é bloqueado; cancelar com motivo continua possível", async () => {
    const { november } = await withNovemberInvoice();

    await expect(softDeleteInvoice(november.id, scope)).rejects.toThrow(
      /não pode ser excluída/,
    );
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: november.id } }))
        .deletedAt,
    ).toBeNull();

    const cancelled = await updateInvoice(
      november.id,
      { status: "CANCELLED", cancelReason: "Pedido do cliente" },
      scope,
    );
    expect(cancelled.status).toBe("CANCELLED");
  });

  it("o vencimento da PENDING não é editável (nem o da paga)", async () => {
    const { seed, november } = await withNovemberInvoice();
    await expect(
      updateInvoice(november.id, { dueDate: "2026-11-30" }, scope),
    ).rejects.toThrow(/sequência de datas/);
    await expect(
      updateInvoice(seed.id, { dueDate: "2026-10-30" }, scope),
    ).rejects.toThrow(/âncora/);
    // O valor continua editável.
    await expect(
      updateInvoice(november.id, { amount: 215 }, scope),
    ).resolves.toMatchObject({ amount: 215 });
  });

  it("sucessora excluída por fora do fluxo: não gera às cegas, registra e aparece no diagnóstico", async () => {
    const { client, deal, november } = await withNovemberInvoice();
    await pay(november.id, iso("2026-11-20"));
    await reconcile(deal.id, iso("2026-12-16"));
    const rows = await seriesOf(client.id);
    expect(rows).toHaveLength(3);
    // Alguém força um soft delete direto no banco (fluxo protegido ignorado).
    await prisma.invoice.update({
      where: { id: rows[2].id },
      data: { deletedAt: new Date() },
    });

    await reconcile(deal.id, iso("2026-12-18"));

    // Nada é inventado em silêncio...
    expect(
      (await seriesOf(client.id)).filter((i) => i.deletedAt === null),
    ).toHaveLength(2);
    // ...o problema aparece no diagnóstico...
    const diagnosis = await diagnoseLifecycleRecurrence(
      { tenantId: TENANT, space: SPACE },
      { todayKey: "2026-12-18" },
    );
    expect(
      diagnosis.issues
        .filter((i) => i.clientId === client.id)
        .map((i) => i.code),
    ).toContain("TAIL_SPAWNED_WITHOUT_SUCCESSOR");
    // ...e no log técnico (nunca em silêncio).
    const logs = await prisma.technicalLogEvent.findMany({
      where: { scope: "ciclo-vida", action: "recurrence-sync" },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    expect(
      logs.some(
        (log) => (log.metadata as { dealId?: string })?.dealId === deal.id,
      ),
    ).toBe(true);
  });
});

describe("diagnóstico", () => {
  it("série saudável não gera ocorrência; outro tenant não enxerga nada", async () => {
    const { client } = await withNovemberInvoice();

    const own = await diagnoseLifecycleRecurrence(
      { tenantId: TENANT, space: SPACE },
      { todayKey: "2026-11-17" },
    );
    expect(own.issues.filter((i) => i.clientId === client.id)).toEqual([]);
    expect(own.seriesChecked).toBeGreaterThanOrEqual(1);

    const other = await diagnoseLifecycleRecurrence({
      tenantId: "outro-tenant",
      space: SPACE,
    });
    expect(other.seriesChecked).toBe(0);
    expect(other.issues).toEqual([]);
  });

  it("cliente cancelado com futura PENDING aparece antes do ciclo agir", async () => {
    const { client } = await withNovemberInvoice();
    await cancelClient(client.id);

    const diagnosis = await diagnoseLifecycleRecurrence(
      { tenantId: TENANT, space: SPACE },
      { todayKey: "2026-11-17" },
    );
    expect(
      diagnosis.issues
        .filter((i) => i.clientId === client.id)
        .map((i) => i.code),
    ).toContain("CANCELLED_CLIENT_WITH_FUTURE_PENDING");
  });
});

describe("visão da recorrência do cliente", () => {
  const view = (clientId: string, now: Date) =>
    getClientRecurrenceView(
      { tenantId: TENANT, space: SPACE, clientId },
      { now, timeZone: TZ },
    );

  it("ativa: periodicidade, valor, próxima cobrança e última paga", async () => {
    const { client, seed, november } = await withNovemberInvoice();

    const result = await view(client.id, iso("2026-11-17"));

    expect(result).toMatchObject({
      enabled: true,
      status: "ACTIVE",
      cadence: "MONTHLY",
      currentAmount: 197,
      reason: null,
      nextCharge: {
        invoiceId: november.id,
        dueDate: "2026-11-23",
        amount: 197,
        overdue: false,
      },
      lastPaid: { invoiceId: seed.id, dueDate: "2026-10-23", amount: 197 },
    });
  });

  it("paga em dia: mostra a próxima prevista e quando ela nasce", async () => {
    const { client, november } = await withNovemberInvoice();
    await pay(november.id, iso("2026-11-20"));

    const result = await view(client.id, iso("2026-11-21"));

    expect(result.status).toBe("ACTIVE");
    expect(result.nextCharge).toBeNull();
    expect(result.nextPlanned).toMatchObject({
      dueDate: "2026-12-23",
      opensOn: "2026-12-16",
      amount: 197,
    });
    expect(result.reason).toBe("awaiting_window");
  });

  it("vencida: pausada, com o motivo", async () => {
    const { client } = await withNovemberInvoice();
    const result = await view(client.id, iso("2026-12-05"));
    expect(result.status).toBe("PAUSED");
    expect(result.reason).toBe("paused_overdue");
    expect(result.nextCharge?.overdue).toBe(true);
  });

  it("cancelada: série encerrada, sem próxima cobrança", async () => {
    const { client, deal } = await withNovemberInvoice();
    await cancelClient(client.id);
    await reconcile(deal.id, iso("2026-11-17"));

    const result = await view(client.id, iso("2026-11-18"));

    expect(result.status).toBe("CANCELLED");
    expect(result.nextCharge).toBeNull();
    expect(result.nextPlanned).toBeNull();
    expect(result.reason).toBe("series_ended");
  });

  it("sem série: plano pontual, série não iniciada e trava desligada", async () => {
    const oneTime = await fixture("ONE_TIME");
    expect(await view(oneTime.client.id, iso("2026-11-17"))).toMatchObject({
      status: "NONE",
      reason: "one_time",
    });

    const monthly = await fixture("MONTHLY");
    expect(await view(monthly.client.id, iso("2026-11-17"))).toMatchObject({
      status: "NONE",
      reason: "not_started",
    });

    setLifecycleRecurrenceEnabledForTest(false);
    expect(await view(monthly.client.id, iso("2026-11-17"))).toMatchObject({
      enabled: false,
      status: "NONE",
      reason: "generation_disabled",
    });
  });

  it("cliente fora do produto SaaS (sem negócio de pacote) não ganha explicação nem card", async () => {
    const client = await prisma.client.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        companyName: `Cliente agência ${randomUUID()}`,
        email: `agencia-${randomUUID()}@example.com`,
        status: "ACTIVE",
      },
    });
    created.clientIds.push(client.id);

    expect(await view(client.id, iso("2026-11-17"))).toMatchObject({
      status: "NONE",
      reason: null,
      explanation: "",
    });
    await prisma.client.update({
      where: { id: client.id },
      data: { status: "CANCELLED" },
    });
    expect(await view(client.id, iso("2026-11-17"))).toMatchObject({
      status: "NONE",
      reason: null,
      explanation: "",
    });
  });

  it("não vaza de outro tenant ou espaço", async () => {
    const { client } = await withNovemberInvoice();
    const foreign = await getClientRecurrenceView(
      { tenantId: "outro-tenant", space: SPACE, clientId: client.id },
      { now: iso("2026-11-17"), timeZone: TZ },
    );
    expect(foreign.status).toBe("NONE");
    expect(foreign.currentAmount).toBeNull();
    const otherSpace = await getClientRecurrenceView(
      { tenantId: TENANT, space: "solar", clientId: client.id },
      { now: iso("2026-11-17"), timeZone: TZ },
    );
    expect(otherSpace.status).toBe("NONE");
  });
});
