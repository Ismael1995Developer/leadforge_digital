/**
 * Teste de INTEGRAÇÃO (Postgres de teste real) da continuidade das séries
 * recorrentes na VIRADA DE ANO — `generateRecurringInvoices`, o mesmo motor
 * do cron `financeiro-recorrentes` e do botão "Gerar recorrentes".
 *
 * Bug reproduzido aqui (desde 252b3bb): o cron delegava a
 * `materializeThroughYearEnd`, que só cria ocorrências até 31/12 do ano da
 * fatura selecionada. Quando a PRÓXIMA já cai no ano seguinte (cauda em
 * dezembro, trimestral de novembro, qualquer anual), nada era criado e a
 * série morria ali — para sempre, porque nada mais continua a cadeia.
 *
 * Relógio: só o `Date` é falseado (`toFake: ["Date"]`) — é por ele que o
 * cron decide o que "já chegou" (`dueDate < início do mês seguinte`). As
 * séries são semeadas por inserção direta, como em
 * `repository.generateRecurringInvoices.integration.test.ts`, para não passar
 * pelo front-load de `createInvoice`.
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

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

import type { Prisma, Recurrence } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { generateRecurringInvoices } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const createdGroupIds: string[] = [];
const createdClientIds: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  const groupIds = createdGroupIds.splice(0);
  if (groupIds.length) {
    await prisma.invoice.deleteMany({
      where: { recurringGroupId: { in: groupIds } },
    });
  }
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
});

/** Congela "hoje" (só o Date); chamar de novo avança o relógio. */
function today(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

/** Cauda de uma série recorrente ainda sem sucessor. */
async function seriesTail(
  dueDate: string,
  overrides: Partial<Prisma.InvoiceUncheckedCreateInput> & {
    recurrenceCadence?: Recurrence;
  } = {},
) {
  const recurringGroupId = randomUUID();
  createdGroupIds.push(recurringGroupId);
  return prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      type: "RECEIVABLE",
      description: `Mensalidade virada de ano ${recurringGroupId}`,
      amount: "196.90",
      dueDate: new Date(`${dueDate}T00:00:00.000Z`),
      recurring: true,
      recurringSpawned: false,
      recurrenceCadence: "MONTHLY",
      recurringGroupId,
      status: "PENDING",
      ...overrides,
    },
  });
}

const series = (recurringGroupId: string) =>
  prisma.invoice.findMany({
    where: { recurringGroupId },
    orderBy: { dueDate: "asc" },
  });

const dueDays = async (recurringGroupId: string) =>
  (await series(recurringGroupId)).map((i) =>
    i.dueDate.toISOString().slice(0, 10),
  );

const runCron = () => generateRecurringInvoices(undefined, SPACE);

describe("virada de ano — mensal", () => {
  it("cauda em 31/12/2026: o cron de dezembro cria janeiro/2027", async () => {
    const tail = await seriesTail("2026-12-31");
    today("2026-12-15T12:00:00.000Z");

    await runCron();

    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2026-12-31",
      "2027-01-31",
    ]);
    const [first, next] = await series(tail.recurringGroupId!);
    expect(first.recurringSpawned).toBe(true);
    expect(next).toMatchObject({
      status: "PENDING",
      recurring: true,
      recurringSpawned: false,
      recurrenceCadence: "MONTHLY",
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(next.amount.toString()).toBe("196.9");
  });

  it("duas execuções no mesmo mês não duplicam; em janeiro o ano novo é materializado como sempre", async () => {
    const tail = await seriesTail("2026-12-31");
    today("2026-12-15T12:00:00.000Z");
    await runCron();
    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2026-12-31",
      "2027-01-31",
    ]);

    // Janeiro chegou: mesmo comportamento de qualquer cauda no meio do ano
    // (até 31/12 do ano dela). Bug-010: o dia corta no fim do mês curto e
    // volta ao dia da série depois (31/01 → 28/02 → 31/03 → 30/04…).
    today("2027-01-10T12:00:00.000Z");
    await runCron();
    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
      "2027-06-30",
      "2027-07-31",
      "2027-08-31",
      "2027-09-30",
      "2027-10-31",
      "2027-11-30",
      "2027-12-31",
    ]);
  });

  it("série iniciada em 31/01 volta ao dia 31 depois de fevereiro e atravessa o ano no 31 (Bug-010)", async () => {
    const tail = await seriesTail("2026-01-31");
    today("2026-01-20T12:00:00.000Z");
    await runCron();
    const ate2026 = await dueDays(tail.recurringGroupId!);
    expect(ate2026.at(1)).toBe("2026-02-28");
    expect(ate2026.slice(1, 4)).toEqual([
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);
    expect(ate2026.at(-1)).toBe("2026-12-31");

    today("2026-12-01T12:00:00.000Z");
    await runCron();
    expect((await dueDays(tail.recurringGroupId!)).at(-1)).toBe("2027-01-31");
  });

  it("cauda de dezembro ainda não chegou (cron de novembro): nada é criado", async () => {
    const tail = await seriesTail("2026-12-31");
    today("2026-11-20T12:00:00.000Z");
    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual(["2026-12-31"]);
  });
});

describe("virada de ano — outras cadências", () => {
  it("anual: a primeira ocorrência de 2026 gera a de 2027 (uma só por rodada)", async () => {
    const tail = await seriesTail("2026-03-10", {
      recurrenceCadence: "YEARLY",
    });
    today("2026-10-14T12:00:00.000Z");

    await runCron();
    await runCron();

    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2026-03-10",
      "2027-03-10",
    ]);
  });

  it("anual a partir de 29/02 (ano bissexto): limita ao 28/02 e alcança o presente uma ocorrência por rodada", async () => {
    const tail = await seriesTail("2024-02-29", {
      recurrenceCadence: "YEARLY",
    });
    today("2026-10-14T12:00:00.000Z");

    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2024-02-29",
      "2025-02-28",
    ]);
    await runCron();
    await runCron();
    await runCron();
    // 2027-02-28 ainda não "chegou" em out/2026: a cadeia para nela.
    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2024-02-29",
      "2025-02-28",
      "2026-02-28",
      "2027-02-28",
    ]);
  });

  it("trimestral de novembro atravessa para fevereiro", async () => {
    const tail = await seriesTail("2026-11-15", {
      recurrenceCadence: "QUARTERLY",
    });
    today("2026-11-20T12:00:00.000Z");
    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2026-11-15",
      "2027-02-15",
    ]);
  });
});

describe("Bug-010 — dia da série depois de mês curto", () => {
  it("série que já derivou para o 28 volta ao dia 31 na próxima ocorrência", async () => {
    const root = await seriesTail("2026-01-31", {
      recurringSpawned: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    // Ocorrência gerada pela regra antiga, já presa no dia 28.
    await prisma.invoice.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "RECEIVABLE",
        description: root.description,
        amount: root.amount,
        dueDate: new Date("2026-11-28T00:00:00.000Z"),
        recurring: true,
        recurringSpawned: false,
        recurrenceCadence: "MONTHLY",
        recurringGroupId: root.recurringGroupId,
        status: "PENDING",
        createdAt: new Date("2026-02-01T00:00:00.000Z"),
      },
    });
    today("2026-11-20T12:00:00.000Z");

    await runCron();

    expect((await dueDays(root.recurringGroupId!)).at(-1)).toBe("2026-12-31");
  });

  it("parcela mudada à mão para outro dia continua ditando as seguintes", async () => {
    const root = await seriesTail("2026-01-31", {
      recurringSpawned: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    await prisma.invoice.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "RECEIVABLE",
        description: root.description,
        amount: root.amount,
        dueDate: new Date("2026-10-10T00:00:00.000Z"),
        recurring: true,
        recurringSpawned: false,
        recurrenceCadence: "MONTHLY",
        recurringGroupId: root.recurringGroupId,
        status: "PENDING",
        createdAt: new Date("2026-02-01T00:00:00.000Z"),
      },
    });
    today("2026-10-05T12:00:00.000Z");

    await runCron();

    expect((await dueDays(root.recurringGroupId!)).slice(-3)).toEqual([
      "2026-10-10",
      "2026-11-10",
      "2026-12-10",
    ]);
  });
});

describe("virada de ano — o que NÃO pode mudar", () => {
  it("cauda cancelada não continua", async () => {
    const tail = await seriesTail("2026-12-31", { status: "CANCELLED" });
    today("2026-12-15T12:00:00.000Z");
    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual(["2026-12-31"]);
    expect((await series(tail.recurringGroupId!))[0].recurringSpawned).toBe(
      false,
    );
  });

  it("cliente bloqueado: pausa como hoje; ao desbloquear, a próxima rodada continua", async () => {
    const client = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: `Cliente bloqueado ${randomUUID()}`,
        email: `bloqueado-${randomUUID()}@example.com`,
        billingBlocked: true,
      },
    });
    createdClientIds.push(client.id);
    const tail = await seriesTail("2026-12-31", { clientId: client.id });
    today("2026-12-15T12:00:00.000Z");

    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual(["2026-12-31"]);

    await prisma.client.update({
      where: { id: client.id },
      data: { billingBlocked: false },
    });
    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2026-12-31",
      "2027-01-31",
    ]);
  });

  it("cauda PAGA continua sem ter valor, status ou pagamento alterados", async () => {
    const paidAt = new Date("2026-12-20T15:00:00.000Z");
    const tail = await seriesTail("2026-12-31", {
      status: "PAID",
      paidAt,
      paidAmount: "196.90",
      paymentMethod: "pix",
    });
    today("2026-12-21T12:00:00.000Z");

    await runCron();

    const [first, next] = await series(tail.recurringGroupId!);
    expect(first).toMatchObject({
      id: tail.id,
      status: "PAID",
      paidAt,
      paymentMethod: "pix",
    });
    expect(first.amount.toString()).toBe("196.9");
    expect(first.paidAmount?.toString()).toBe("196.9");
    expect(next).toMatchObject({
      status: "PENDING",
      paidAt: null,
      paidAmount: null,
    });
  });

  it("outro espaço e outro tenant não são tocados pelo cron deste espaço", async () => {
    const otherSpace = await seriesTail("2026-12-31", { space: "solar" });
    const otherTenant = await seriesTail("2026-12-31", {
      tenantId: "outro-tenant-virada",
    });
    today("2026-12-15T12:00:00.000Z");

    await runCron();

    expect(await dueDays(otherSpace.recurringGroupId!)).toEqual(["2026-12-31"]);
    expect(await dueDays(otherTenant.recurringGroupId!)).toEqual([
      "2026-12-31",
    ]);
  });
});

describe("virada de ano — concorrência", () => {
  it("dois crons simultâneos na cauda de dezembro criam janeiro uma vez só", async () => {
    const tail = await seriesTail("2026-12-31");
    today("2026-12-15T12:00:00.000Z");

    await Promise.all([runCron(), runCron()]);

    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2026-12-31",
      "2027-01-31",
    ]);
  });

  it("quem perde o claim reconhece o sucessor já criado e não conta nem duplica", async () => {
    const tail = await seriesTail("2026-12-31");
    today("2026-12-15T12:00:00.000Z");

    // Outro worker reivindica a cauda e cria janeiro, ainda sem commit.
    let release!: () => void;
    const canRelease = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const held = prisma.$transaction(async (tx) => {
      const claim = await tx.invoice.updateMany({
        where: { id: tail.id, recurringSpawned: false },
        data: { recurringSpawned: true },
      });
      expect(claim.count).toBe(1);
      await tx.invoice.create({
        data: {
          tenantId: TENANT_ID,
          space: SPACE,
          type: "RECEIVABLE",
          description: tail.description,
          amount: tail.amount,
          dueDate: new Date("2027-01-31T00:00:00.000Z"),
          status: "PENDING",
          recurring: true,
          recurringSpawned: false,
          recurrenceCadence: "MONTHLY",
          recurringGroupId: tail.recurringGroupId,
        },
      });
      locked();
      await canRelease;
    });
    await isLocked;

    const pending = runCron();
    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    await pending;

    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2026-12-31",
      "2027-01-31",
    ]);
  });
});
