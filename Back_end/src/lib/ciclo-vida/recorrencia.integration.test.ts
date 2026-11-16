/**
 * Recorrência do cliente SaaS (PR 4C.1) contra o Postgres de teste, dirigida
 * pelo ciclo de vida de verdade (`reconcileDealLifecycle`): a 1ª cobrança é
 * criada e paga, a série nasce, a próxima fatura sai pela âncora. Relógio
 * injetado; SMTP sempre mockado; nenhuma chamada ao Mercado Pago.
 *
 * Usa o tenant/space reais (`leadforge`/`marketing`), como os demais testes do
 * ciclo: é por eles que o pipeline "Aquisição Digital" é resolvido.
 *
 * Linha do tempo base: teste termina 20/10 → 1ª cobrança vence 23/10 (âncora)
 * e é paga em 22/10; a próxima (mensal) vence 23/11 e nasce em 16/11.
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

import type { Prisma, SitePackageBillingPeriod } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import { afterInvoiceSettled } from "@backend/lib/cobranca/repository";
import {
  generateRecurringInvoices,
  postponeInvoice,
  updateInvoice,
} from "@backend/lib/financeiro/repository";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";
import {
  reconcileDealLifecycle,
  resolveLifecyclePipeline,
  type LifecycleContext,
} from "./repository";
import { LIFECYCLE_PIPELINE_STAGES } from "./types";
import { setLifecycleRecurrenceEnabledForTest } from "./recorrencia-flag";
import { previewLifecycleRecurrence } from "./recorrencia-preview";
import { findLifecycleFirstCharge } from "./recorrencia-repository";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing" as const;
const TZ = "America/Sao_Paulo";
const DAY = 86_400_000;
const TRIAL_END = new Date("2026-10-20T16:00:00Z");
const T0 = new Date("2026-10-20T17:00:00Z");
const PAID_AT = new Date("2026-10-22T15:00:00Z");
/** Âncora: vencimento da 1ª cobrança (fim do teste + 3 dias). */
const ANCHOR = "2026-10-23";
const iso = (day: string, hour = 12) => new Date(`${day}T${hour}:00:00Z`);

const created = {
  clientIds: [] as string[],
  dealIds: [] as string[],
  packageIds: [] as string[],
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
});

afterEach(async () => {
  setLifecycleRecurrenceEnabledForTest(undefined);
  const { clientIds, dealIds, packageIds } = created;
  const invoiceIds = (
    await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((inv) => inv.id);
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
  created.clientIds.length = 0;
  created.dealIds.length = 0;
  created.packageIds.length = 0;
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
      name: `Plano 4C ${suffix}`,
      slug: `plano-4c-${suffix}`,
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
      companyName: `Cliente 4C ${suffix}`,
      email: `cliente-4c-${suffix}@example.com`,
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

/** Gera a 1ª cobrança do ciclo e a paga em 22/10 (sem rodar o reconcile). */
async function firstChargeUnpaid() {
  const fx = await fixture();
  await reconcile(fx.deal.id, T0);
  const first = await prisma.invoice.findFirstOrThrow({
    where: { clientId: fx.client.id },
  });
  expect(first.dueDate.toISOString().slice(0, 10)).toBe(ANCHOR);
  return { ...fx, first };
}

/** 1ª cobrança paga + reconcile: o cliente fica ACTIVE e (flag ligada) ganha a série. */
async function firstPaid(period: SitePackageBillingPeriod = "MONTHLY") {
  const fx = await fixture(period);
  await reconcile(fx.deal.id, T0);
  const first = await prisma.invoice.findFirstOrThrow({
    where: { clientId: fx.client.id },
  });
  await pay(first.id, PAID_AT);
  await reconcile(fx.deal.id, PAID_AT);
  return { ...fx, firstId: first.id };
}

const seriesOf = (clientId: string) =>
  prisma.invoice.findMany({
    where: { clientId },
    orderBy: { dueDate: "asc" },
  });
const dueDays = async (clientId: string) =>
  (await seriesOf(clientId)).map((i) => i.dueDate.toISOString().slice(0, 10));
const eventsOf = (dealId: string, type: string) =>
  prisma.commercialFlowEvent.findMany({ where: { dealId, type } });

describe("criação da série", () => {
  it("trava desligada: a 1ª fatura paga continua sendo a única, sem série", async () => {
    setLifecycleRecurrenceEnabledForTest(false);
    const { client, deal } = await firstPaid();

    await reconcile(deal.id, iso("2026-11-16"));

    const [only, ...rest] = await seriesOf(client.id);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({
      status: "PAID",
      recurringGroupId: null,
      recurrenceManagedBy: null,
      recurring: false,
    });
  });

  it("1ª fatura paga vira a semente: identidade da série gravada, resto intacto", async () => {
    const { client, deal } = await firstChargeUnpaid();
    const before = await prisma.invoice.findFirstOrThrow({
      where: { clientId: client.id },
    });
    await pay(before.id, PAID_AT);
    await reconcile(deal.id, PAID_AT);

    const seed = await prisma.invoice.findUniqueOrThrow({
      where: { id: before.id },
    });
    expect(seed).toMatchObject({
      recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
      recurrenceCadence: "MONTHLY",
      recurring: true,
      recurringSpawned: false,
      status: "PAID",
    });
    expect(seed.recurringGroupId).toBeTruthy();
    expect(seed.amount.toString()).toBe(before.amount.toString());
    expect(seed.dueDate.toISOString()).toBe(before.dueDate.toISOString());
    expect(seed.paidAt?.toISOString()).toBe(PAID_AT.toISOString());
    expect(seed.description).toBe(before.description);
    expect(
      await eventsOf(deal.id, "lifecycle.recurrence_series_created"),
    ).toHaveLength(1);
  });

  it("reconciliações repetidas e simultâneas criam UMA série", async () => {
    const { client, deal, firstId } = await firstPaid();
    const group = (
      await prisma.invoice.findUniqueOrThrow({
        where: { id: firstId },
      })
    ).recurringGroupId;

    await Promise.all([
      reconcile(deal.id, PAID_AT),
      reconcile(deal.id, PAID_AT),
    ]);
    await reconcile(deal.id, PAID_AT);

    const seed = await prisma.invoice.findUniqueOrThrow({
      where: { id: firstId },
    });
    expect(seed.recurringGroupId).toBe(group);
    expect(await seriesOf(client.id)).toHaveLength(1);
    expect(
      await eventsOf(deal.id, "lifecycle.recurrence_series_created"),
    ).toHaveLength(1);
  });

  it("replay de pagamento (afterInvoiceSettled duas vezes) não duplica a série", async () => {
    const { client, deal } = await firstChargeUnpaid();
    const first = await prisma.invoice.findFirstOrThrow({
      where: { clientId: client.id },
    });
    await pay(first.id, PAID_AT);
    const settled = {
      id: first.id,
      tenantId: first.tenantId,
      space: first.space,
      clientId: first.clientId,
      proposalId: null,
      dueDate: first.dueDate,
    };

    // Bug-029: `afterInvoiceSettled` recalcula o ciclo de vida com o relógio
    // REAL. Com as datas fixas deste arquivo, a partir de 2026-11-16 a próxima
    // cobrança (vencimento 23/11) entrava na janela e virava uma 2ª fatura
    // legítima — o teste deixava de medir o replay. O relógio fica no
    // instante do pagamento; só `Date` é falso (o Prisma segue real).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(PAID_AT);
    try {
      await afterInvoiceSettled(settled, PAID_AT);
      await afterInvoiceSettled(settled, PAID_AT);
    } finally {
      vi.useRealTimers();
    }

    const rows = await seriesOf(client.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].recurrenceManagedBy).toBe("CUSTOMER_LIFECYCLE");
    expect(
      await eventsOf(deal.id, "lifecycle.recurrence_series_created"),
    ).toHaveLength(1);
  });

  it("plano ONE_TIME: nenhuma série", async () => {
    const { client, deal } = await firstPaid("ONE_TIME");
    await reconcile(deal.id, iso("2026-11-16"));
    const [only, ...rest] = await seriesOf(client.id);
    expect(rest).toEqual([]);
    expect(only.recurrenceManagedBy).toBeNull();
  });

  it("cliente com dois negócios: só o da 1ª cobrança cria a série", async () => {
    const { client, deal } = await firstChargeUnpaid();
    const pipeline = await resolveLifecyclePipeline(SPACE);
    const other = await prisma.deal.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: `Segundo teste ${randomUUID()}`,
        clientId: client.id,
        pipelineId: pipeline!.pipelineId,
        stageId: pipeline!.stageBySlug.get("teste_7_dias")!.id,
        stage: "NEGOTIATION",
        estimatedValue: 99,
        trialStartedAt: new Date(TRIAL_END.getTime() - 7 * DAY),
        trialEndsAt: TRIAL_END,
      },
    });
    created.dealIds.push(other.id);
    const first = await prisma.invoice.findFirstOrThrow({
      where: { clientId: client.id },
    });
    await pay(first.id, PAID_AT);

    await Promise.all([
      reconcile(deal.id, PAID_AT),
      reconcile(other.id, PAID_AT),
    ]);

    const rows = await seriesOf(client.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].recurrenceManagedBy).toBe("CUSTOMER_LIFECYCLE");
    expect(
      await eventsOf(other.id, "lifecycle.recurrence_series_created"),
    ).toEqual([]);
  });

  it("a 1ª cobrança só vale para o mesmo tenant, espaço e cliente", async () => {
    const { client, deal, first } = await firstChargeUnpaid();
    const scope = {
      tenantId: TENANT,
      space: SPACE as string,
      dealId: deal.id,
      clientId: client.id,
    };
    expect((await findLifecycleFirstCharge(prisma, scope))?.id).toBe(first.id);
    expect(
      await findLifecycleFirstCharge(prisma, { ...scope, tenantId: "outro" }),
    ).toBeNull();
    expect(
      await findLifecycleFirstCharge(prisma, { ...scope, space: "solar" }),
    ).toBeNull();
    expect(
      await findLifecycleFirstCharge(prisma, { ...scope, clientId: "outro" }),
    ).toBeNull();
  });
});

describe("geração da próxima fatura", () => {
  it("fora da janela não gera; na janela gera SÓ a próxima, com o preço da série", async () => {
    const { client, deal, firstId } = await firstPaid();

    await reconcile(deal.id, iso("2026-11-15"));
    expect(await dueDays(client.id)).toEqual([ANCHOR]);

    await reconcile(deal.id, iso("2026-11-16"));
    expect(await dueDays(client.id)).toEqual([ANCHOR, "2026-11-23"]);
    const [seed, next] = await seriesOf(client.id);
    expect(seed.recurringSpawned).toBe(true);
    expect(next).toMatchObject({
      status: "PENDING",
      type: "RECEIVABLE",
      recurring: true,
      recurringSpawned: false,
      recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
      recurrenceCadence: "MONTHLY",
      recurringGroupId: seed.recurringGroupId,
      tenantId: TENANT,
      space: SPACE,
      lineType: "RECURRING_FEE",
    });
    expect(next.amount.toString()).toBe(seed.amount.toString());
    expect(next.id).not.toBe(firstId);
    expect(next.description).toMatch(/mensalidade 11\/2026$/);
    expect(
      await eventsOf(deal.id, "lifecycle.recurrence_invoice_created"),
    ).toHaveLength(1);
  });

  it("rodadas repetidas e simultâneas não duplicam a competência", async () => {
    const { client, deal } = await firstPaid();
    const window = iso("2026-11-18");

    await Promise.all([reconcile(deal.id, window), reconcile(deal.id, window)]);
    await reconcile(deal.id, iso("2026-11-19"));
    await reconcile(deal.id, iso("2026-11-22"));

    expect(await dueDays(client.id)).toEqual([ANCHOR, "2026-11-23"]);
  });

  it("preço: pacote ou Deal alterados depois não mudam a série", async () => {
    const { client, deal, sitePackage } = await firstPaid();
    await prisma.sitePackage.update({
      where: { id: sitePackage.id },
      data: { priceOverride: 230, pricePeriod: "YEARLY" },
    });
    await prisma.deal.update({
      where: { id: deal.id },
      data: { estimatedValue: 999 },
    });

    await reconcile(deal.id, iso("2026-11-16"));

    const [, next] = await seriesOf(client.id);
    expect(next.amount.toString()).toBe("197");
    // Cadência congelada na série: o pacote virar anual não muda nada.
    expect(next.recurrenceCadence).toBe("MONTHLY");
    expect(next.dueDate.toISOString().slice(0, 10)).toBe("2026-11-23");
  });

  it("a PENDING editada vira a nova base de preço das seguintes", async () => {
    const { client, deal } = await firstPaid();
    await reconcile(deal.id, iso("2026-11-16"));
    const [, next] = await seriesOf(client.id);
    await prisma.invoice.update({
      where: { id: next.id },
      data: { amount: 230 },
    });
    await pay(next.id, iso("2026-11-20"));
    await reconcile(deal.id, iso("2026-11-20"));

    await reconcile(deal.id, iso("2026-12-16"));

    const rows = await seriesOf(client.id);
    expect(rows.at(-1)?.dueDate.toISOString().slice(0, 10)).toBe("2026-12-23");
    expect(rows.at(-1)?.amount.toString()).toBe("230");
  });

  it("plano anual: +12 meses da âncora, 7 dias antes", async () => {
    const { client, deal } = await firstPaid("YEARLY");
    await reconcile(deal.id, iso("2027-10-15"));
    expect(await dueDays(client.id)).toEqual([ANCHOR]);

    await reconcile(deal.id, iso("2027-10-16"));
    expect(await dueDays(client.id)).toEqual([ANCHOR, "2027-10-23"]);
    const [, next] = await seriesOf(client.id);
    expect(next.recurrenceCadence).toBe("YEARLY");
    expect(next.description).toMatch(/anuidade 2027$/);
  });

  it("existindo uma PENDING na série, nada novo é gerado", async () => {
    const { client, deal } = await firstPaid();
    await reconcile(deal.id, iso("2026-11-16"));
    await reconcile(deal.id, iso("2026-11-23"));
    await reconcile(deal.id, iso("2026-11-24"));
    expect(await dueDays(client.id)).toEqual([ANCHOR, "2026-11-23"]);
  });

  it("virada de ano: dezembro → janeiro pela âncora", async () => {
    const { client, deal } = await firstPaid();
    await reconcile(deal.id, iso("2026-11-16"));
    let [, next] = await seriesOf(client.id);
    await pay(next.id, iso("2026-11-20"));
    await reconcile(deal.id, iso("2026-11-20"));
    await reconcile(deal.id, iso("2026-12-16"));
    next = (await seriesOf(client.id)).at(-1)!;
    await pay(next.id, iso("2026-12-20"));
    await reconcile(deal.id, iso("2026-12-20"));

    await reconcile(deal.id, iso("2027-01-16"));

    expect(await dueDays(client.id)).toEqual([
      ANCHOR,
      "2026-11-23",
      "2026-12-23",
      "2027-01-23",
    ]);
  });
});

describe("suspensão e reativação", () => {
  it("suspenso não gera nem acumula; ao pagar, pula os períodos e nunca cobra retroativo", async () => {
    const { client, deal } = await firstPaid();
    await reconcile(deal.id, iso("2026-11-16"));
    const [, nov] = await seriesOf(client.id);

    // Novembro vence em 23/11 e não é pago: suspenso a partir de D+6 (29/11).
    await reconcile(deal.id, iso("2026-12-02"));
    await reconcile(deal.id, iso("2026-12-16"));
    await reconcile(deal.id, iso("2027-01-05"));
    const blocked = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(blocked.billingBlocked).toBe(true);
    expect(await dueDays(client.id)).toEqual([ANCHOR, "2026-11-23"]);

    // Paga novembro em 10/01: dez/23 ficou para trás (pulado). A próxima
    // nominal é jan/23, ainda fora da janela de 7 dias.
    const payDay = iso("2027-01-10");
    await pay(nov.id, payDay);
    await reconcile(deal.id, payDay);
    await reconcile(deal.id, payDay);
    expect(await dueDays(client.id)).toEqual([ANCHOR, "2026-11-23"]);

    await reconcile(deal.id, iso("2027-01-16"));
    expect(await dueDays(client.id)).toEqual([
      ANCHOR,
      "2026-11-23",
      "2027-01-23",
    ]);
  });

  it("reativado a menos de 3 dias do vencimento: só essa fatura vence em hoje + 3", async () => {
    const { client, deal } = await firstPaid();
    await reconcile(deal.id, iso("2026-11-16"));
    const [, nov] = await seriesOf(client.id);
    await reconcile(deal.id, iso("2026-12-02"));

    // Paga em 21/01: a nominal é 23/01 (a 2 dias) → vence em 24/01.
    const payDay = iso("2027-01-21");
    await pay(nov.id, payDay);
    await reconcile(deal.id, payDay);
    await reconcile(deal.id, payDay);

    expect(await dueDays(client.id)).toEqual([
      ANCHOR,
      "2026-11-23",
      "2027-01-24",
    ]);
    const shifted = (await seriesOf(client.id)).at(-1)!;
    // A seguinte volta à âncora original.
    await pay(shifted.id, iso("2027-01-22"));
    await reconcile(deal.id, iso("2027-01-22"));
    await reconcile(deal.id, iso("2027-02-16"));
    expect((await dueDays(client.id)).at(-1)).toBe("2027-02-23");
  });

  it("cliente cancelado: não gera e a paga fica intacta", async () => {
    const { client, deal, firstId } = await firstPaid();
    await prisma.client.update({
      where: { id: client.id },
      data: { status: "CANCELLED" },
    });

    await reconcile(deal.id, iso("2026-11-16"));

    expect(await seriesOf(client.id)).toHaveLength(1);
    const seed = await prisma.invoice.findUniqueOrThrow({
      where: { id: firstId },
    });
    expect(seed).toMatchObject({ status: "PAID" });
    expect(seed.paidAt?.toISOString()).toBe(PAID_AT.toISOString());
  });
});

describe("exclusão do motor genérico e travas", () => {
  it("o cron e o botão 'Gerar recorrentes' nunca avançam a série do ciclo de vida", async () => {
    const { client, deal } = await firstPaid();
    expect(systemFinanceTenantId()).toBe(TENANT);

    const createdByEngine = await generateRecurringInvoices(undefined, SPACE);
    await generateRecurringInvoices(undefined, SPACE);

    expect(createdByEngine).toBeGreaterThanOrEqual(0);
    expect(await dueDays(client.id)).toEqual([ANCHOR]);
    const seed = (await seriesOf(client.id))[0];
    expect(seed.recurringSpawned).toBe(false);
    // O ciclo de vida continua dono: gera quando é a hora.
    await reconcile(deal.id, iso("2026-11-16"));
    expect(await dueDays(client.id)).toEqual([ANCHOR, "2026-11-23"]);
  });

  it("adiar é bloqueado; recorrência e cadência não mudam; valor da PENDING é editável", async () => {
    const { client, deal } = await firstPaid();
    await reconcile(deal.id, iso("2026-11-16"));
    const [seed, next] = await seriesOf(client.id);
    const scope = {
      tenantId: TENANT,
      canSeeSensitive: true,
    } as Parameters<typeof updateInvoice>[2];

    await expect(postponeInvoice(next.id, scope)).rejects.toThrow(/adiada/);
    await expect(
      updateInvoice(next.id, { recurring: false }, scope),
    ).rejects.toThrow();
    await expect(
      updateInvoice(next.id, { recurrenceCadence: "YEARLY" }, scope),
    ).rejects.toThrow();
    await expect(
      updateInvoice(seed.id, { dueDate: "2026-10-30" }, scope),
    ).rejects.toThrow(/âncora/);

    const edited = await updateInvoice(next.id, { amount: 215 }, scope);
    expect(edited.amount).toBe(215);

    const after = await prisma.invoice.findUniqueOrThrow({
      where: { id: next.id },
    });
    expect(after).toMatchObject({
      recurringSpawned: false,
      recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
    });
    expect(after.dueDate.toISOString().slice(0, 10)).toBe("2026-11-23");
  });

  it("o banco recusa duas faturas vivas na mesma competência da série", async () => {
    const { client, deal } = await firstPaid();
    await reconcile(deal.id, iso("2026-11-16"));
    const [, next] = await seriesOf(client.id);

    const duplicate: Prisma.InvoiceUncheckedCreateInput = {
      tenantId: TENANT,
      space: SPACE,
      clientId: client.id,
      type: "RECEIVABLE",
      description: "duplicada",
      amount: 197,
      dueDate: next.dueDate,
      recurring: true,
      recurrenceCadence: "MONTHLY",
      recurringGroupId: next.recurringGroupId,
      recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
    };
    await expect(prisma.invoice.create({ data: duplicate })).rejects.toThrow();

    // Cancelada não conta como viva (a competência pode ser refeita).
    await prisma.invoice.update({
      where: { id: next.id },
      data: { status: "CANCELLED" },
    });
    await expect(
      prisma.invoice.create({ data: duplicate }),
    ).resolves.toBeTruthy();
  });
});

describe("prévia somente leitura", () => {
  it("lista quem ganharia série, sem gravar nada, e depois mostra a série", async () => {
    setLifecycleRecurrenceEnabledForTest(false);
    const { client, deal, firstId } = await firstPaid();
    const before = await prisma.invoice.findMany({
      where: { clientId: client.id },
    });

    const preview = await previewLifecycleRecurrence(
      { tenantId: TENANT, space: SPACE },
      { now: iso("2026-11-16") },
    );

    expect(preview.enabled).toBe(false);
    const item = preview.items.find((i) => i.clientId === client.id);
    expect(item).toMatchObject({
      status: "WOULD_CREATE",
      firstInvoiceId: firstId,
      cadence: "MONTHLY",
      anchor: ANCHOR,
      amount: 197,
      nextDueDate: "2026-11-23",
      shifted: false,
      generatesNow: true,
      skipsPastPeriods: false,
    });
    expect(preview.wouldCreateSeries).toBeGreaterThanOrEqual(1);

    // Nada foi gravado.
    const after = await prisma.invoice.findMany({
      where: { clientId: client.id },
    });
    expect(after).toEqual(before);
    expect(
      await eventsOf(deal.id, "lifecycle.recurrence_series_created"),
    ).toEqual([]);

    setLifecycleRecurrenceEnabledForTest(true);
    await reconcile(deal.id, iso("2026-11-10"));
    const withSeries = await previewLifecycleRecurrence(
      { tenantId: TENANT, space: SPACE },
      { now: iso("2026-11-10") },
    );
    expect(withSeries.enabled).toBe(true);
    expect(withSeries.items.find((i) => i.clientId === client.id)?.status).toBe(
      "HAS_SERIES",
    );
  });

  it("cliente que já pagou há meses: avisa que períodos passados não são cobrados", async () => {
    setLifecycleRecurrenceEnabledForTest(false);
    const { client } = await firstPaid();

    const preview = await previewLifecycleRecurrence(
      { tenantId: TENANT, space: SPACE },
      { now: iso("2027-01-21") },
    );

    const item = preview.items.find((i) => i.clientId === client.id);
    expect(item).toMatchObject({
      status: "WOULD_CREATE",
      skipsPastPeriods: true,
      nextNominalDueDate: "2027-01-23",
      nextDueDate: "2027-01-24",
      shifted: true,
    });
  });

  it("outro tenant não enxerga nada", async () => {
    setLifecycleRecurrenceEnabledForTest(false);
    await firstPaid();
    const preview = await previewLifecycleRecurrence({
      tenantId: "outro-tenant",
      space: SPACE,
    });
    expect(preview.items).toEqual([]);
    expect(preview.lifecycleClients).toBe(0);
  });
});
