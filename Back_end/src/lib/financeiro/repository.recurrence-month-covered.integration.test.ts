/**
 * Bug-051 — a recorrência criava a cópia do mês mesmo quando o título já
 * existia, lançado à parte. Postgres de teste real; só o relógio é falseado.
 *
 *   npx vitest run Back_end/src/lib/financeiro/repository.recurrence-month-covered
 */
import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@backend/lib/spaces/server")>()),
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
  getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
}));

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  createInvoice,
  generateRecurringInvoices,
  materializeProposalYear,
} from "./repository";

const SPACE = "marketing" as const;
const descriptions: string[] = [];
const clientIds: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await prisma.invoice.deleteMany({
    where: { description: { in: descriptions.splice(0) } },
  });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
});

function today(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${iso}T12:00:00.000Z`));
}

function titulo() {
  const d = `Despesa ${randomUUID()}`;
  descriptions.push(d);
  return d;
}

type Over = Partial<Prisma.InvoiceUncheckedCreateInput>;

const grava = (description: string, dueDate: string, over: Over = {}) =>
  prisma.invoice.create({
    data: {
      tenantId: "leadforge",
      space: SPACE,
      type: "PAYABLE",
      description,
      amount: "100.00",
      dueDate: new Date(dueDate),
      ...over,
    },
  });

const cauda = (description: string, dueDate: string, over: Over = {}) =>
  grava(description, dueDate, {
    recurring: true,
    recurrenceCadence: "MONTHLY",
    recurringGroupId: randomUUID(),
    ...over,
  });

const meses = (ano: number, de: number, ate: number) =>
  Array.from(
    { length: ate - de + 1 },
    (_, i) => `${ano}-${String(de + i).padStart(2, "0")}`,
  );

const daSerie = async (groupId: string | null) =>
  (
    await prisma.invoice.findMany({
      where: { recurringGroupId: groupId },
      orderBy: { dueDate: "asc" },
    })
  ).map((i) => i.dueDate.toISOString().slice(0, 7));

const cron = () => generateRecurringInvoices(undefined, SPACE);

describe("mês já coberto (Bug-051)", () => {
  it("o caso relatado: ano planejado à parte, a rodada de janeiro não cria nada", async () => {
    const d = titulo();
    const tail = await cauda(d, "2027-01-10");
    for (const m of meses(2027, 2, 12)) await grava(d, `${m}-10`);
    today("2027-01-01");
    await cron();
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual(["2027-01"]);
    // A semente não foi marcada: a série não morreu.
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: tail.id } }))
        .recurringSpawned,
    ).toBe(false);

    // Dezembro chega: só janeiro de 2028, uma vez.
    today("2027-12-01");
    await cron();
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual([
      "2027-01",
      "2028-01",
    ]);

    // Janeiro de 2028: o ano novo sai como sempre.
    today("2028-01-01");
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual([
      "2027-01",
      ...meses(2028, 1, 12),
    ]);
  });

  it("pula só o mês coberto e não altera o título que está lá", async () => {
    const d = titulo();
    const tail = await cauda(d, "2027-01-10");
    const avulso = await grava(d.toUpperCase(), "2027-04-25");
    descriptions.push(avulso.description);
    today("2027-01-01");
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual([
      ...meses(2027, 1, 3),
      ...meses(2027, 5, 12),
    ]);
    expect(
      await prisma.invoice.findUniqueOrThrow({ where: { id: avulso.id } }),
    ).toEqual(avulso);
  });

  it("avulso pago cobre; avulso cancelado ou excluído não bloqueia", async () => {
    const d = titulo();
    const tail = await cauda(d, "2027-08-10");
    await grava(d, "2027-09-10", { status: "PAID", paidAt: new Date() });
    await grava(d, "2027-10-10", { status: "CANCELLED" });
    await grava(d, "2027-11-10", { deletedAt: new Date() });
    today("2027-08-01");
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual([
      "2027-08",
      "2027-10",
      "2027-11",
      "2027-12",
    ]);
  });

  it("ocorrência cancelada da própria série não é recriada nem reaberta", async () => {
    const d = titulo();
    const tail = await cauda(d, "2027-09-10");
    const cancelada = await cauda(d, "2027-10-10", {
      recurringGroupId: tail.recurringGroupId,
      status: "CANCELLED",
    });
    today("2027-09-01");
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual(meses(2027, 9, 12));
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: cancelada.id } }))
        .status,
    ).toBe("CANCELLED");
  });

  it("ocorrência viva da série no mês, em outro dia: segue dela", async () => {
    const d = titulo();
    const tail = await cauda(d, "2027-09-10");
    await cauda(d, "2027-10-22", { recurringGroupId: tail.recurringGroupId });
    today("2027-09-01");
    await cron();
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual(meses(2027, 9, 12));
  });

  it("série com duplicata antiga no mês não derruba a rodada nem cria mais", async () => {
    const d = titulo();
    const tail = await cauda(d, "2027-10-10");
    const mesma = { recurringGroupId: tail.recurringGroupId };
    await cauda(d, "2027-11-10", { ...mesma, recurringSpawned: true });
    await cauda(d, "2027-11-10", { ...mesma, recurringSpawned: true });
    today("2027-10-01");
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual([
      "2027-10",
      "2027-11",
      "2027-11",
    ]);
  });

  it("outro cliente, categoria, espaço, tipo ou origem não bloqueia", async () => {
    const d = titulo();
    const client = await prisma.client.create({
      data: {
        tenantId: "leadforge",
        space: SPACE,
        companyName: d,
        email: `${randomUUID()}@example.com`,
      },
    });
    clientIds.push(client.id);
    const tail = await cauda(d, "2027-07-10", { category: "Casa" });
    await grava(d, "2027-08-10", { clientId: client.id });
    await grava(d, "2027-09-10", { category: "Lazer" });
    await grava(d, "2027-10-10", { space: "particular" });
    await grava(d, "2027-11-10", { type: "RECEIVABLE" });
    await grava(d, "2027-12-10", { contractId: randomUUID() });
    today("2027-07-01");
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual(meses(2027, 7, 12));
  });

  it("virada de ano: janeiro já lançado é pulado quando chega a vez", async () => {
    const d = titulo();
    const tail = await cauda(d, "2027-12-10");
    await grava(d, "2028-01-10");
    today("2027-12-01");
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual(["2027-12"]);
    today("2028-01-02");
    await cron();
    expect(await daSerie(tail.recurringGroupId)).toEqual([
      "2027-12",
      ...meses(2028, 2, 12),
    ]);
  });

  it("criação de recorrente pula os meses já lançados", async () => {
    const d = titulo();
    await grava(d, "2027-10-05");
    const seed = await createInvoice(
      {
        type: "PAYABLE",
        description: d,
        amount: 100,
        dueDate: "2027-09-05",
        recurring: true,
      },
      undefined,
      SPACE,
    );
    expect(await daSerie(seed.recurringGroupId)).toEqual([
      "2027-09",
      "2027-11",
      "2027-12",
    ]);
  });

  it("proposta: o mês coberto ocupa a posição; não passa de 12 meses", async () => {
    const d = titulo();
    const seed = await cauda(d, "2027-06-10", {
      type: "RECEIVABLE",
      proposalId: randomUUID(),
    });
    await grava(d, "2027-08-10", { type: "RECEIVABLE" });
    expect(await materializeProposalYear(seed)).toBe(10);
    expect(await daSerie(seed.recurringGroupId)).toEqual([
      "2027-06",
      "2027-07",
      ...meses(2027, 9, 12),
      ...meses(2028, 1, 5),
    ]);
  });

  it("duas rodadas ao mesmo tempo com mês pulado: nenhuma duplicata", async () => {
    const d = titulo();
    const tail = await cauda(d, "2027-06-10");
    await grava(d, "2027-07-10");
    today("2027-06-01");
    await Promise.all([cron(), cron()]);
    expect(await daSerie(tail.recurringGroupId)).toEqual([
      "2027-06",
      ...meses(2027, 8, 12),
    ]);
  });
});
