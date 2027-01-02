/**
 * Feature-080 — fim de série por data ou por número de parcelas. Postgres de
 * teste real; só o relógio é falseado.
 *
 *   npx vitest run Back_end/src/lib/financeiro/repository.recurrence-end
 */
import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@backend/lib/spaces/server")>()),
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
  getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
}));

import { prisma } from "@backend/lib/prisma";
import {
  createInvoice,
  generateRecurringInvoices,
  updateInvoice as updateScoped,
} from "./repository";

const updateInvoice = (id: string, input: Parameters<typeof updateScoped>[1]) =>
  updateScoped(id, input, { tenantId: "leadforge", canSeeSensitive: true });

const descriptions: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  const where = { description: { in: descriptions.splice(0) } };
  const ids = (
    await prisma.invoice.findMany({ where, select: { id: true } })
  ).map((i) => i.id);
  await prisma.userActivityEvent.deleteMany({
    where: { entityId: { in: ids } },
  });
  await prisma.invoice.deleteMany({ where });
});

function today(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${iso}T12:00:00.000Z`));
}

type Over = Partial<Parameters<typeof createInvoice>[0]>;

async function serie(dueDate: string, over: Over = {}) {
  const description = `Parcelado ${randomUUID()}`;
  descriptions.push(description);
  return createInvoice({
    type: "PAYABLE",
    description,
    amount: 100,
    dueDate,
    recurring: true,
    ...over,
  });
}

const vencimentos = async (description: string) =>
  (
    await prisma.invoice.findMany({
      where: { description, deletedAt: null },
      orderBy: { dueDate: "asc" },
    })
  ).map((i) => i.dueDate.toISOString().slice(0, 10));

const cron = () => generateRecurringInvoices(undefined, "marketing");

describe("fim de série (Feature-080)", () => {
  it("por data: o dia do fim entra e nada depois dele nasce", async () => {
    today("2027-01-05");
    const s = await serie("2027-01-10", { recurrenceEndDate: "2027-04-10" });
    const esperado = ["2027-01-10", "2027-02-10", "2027-03-10", "2027-04-10"];
    expect(await vencimentos(s.description)).toEqual(esperado);
    today("2027-06-01");
    await cron();
    await cron();
    expect(await vencimentos(s.description)).toEqual(esperado);
  });

  it("por parcelas, com a primeira incluída e dia 31", async () => {
    today("2027-01-05");
    const s = await serie("2027-01-31", { recurrenceMaxOccurrences: 3 });
    expect(await vencimentos(s.description)).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
    ]);
    expect(s.recurrenceMaxOccurrences).toBe(3);
  });

  it("vira o ano e para na última parcela", async () => {
    today("2027-11-02");
    const s = await serie("2027-11-10", { recurrenceMaxOccurrences: 4 });
    expect(await vencimentos(s.description)).toHaveLength(2);
    today("2027-12-15");
    await cron();
    today("2028-01-15");
    await cron();
    today("2028-03-15");
    await cron();
    expect(await vencimentos(s.description)).toEqual([
      "2027-11-10",
      "2027-12-10",
      "2028-01-10",
      "2028-02-10",
    ]);
  });

  it("trimestral respeita o número de parcelas", async () => {
    today("2027-01-05");
    const s = await serie("2027-01-10", {
      recurrenceCadence: "QUARTERLY",
      recurrenceMaxOccurrences: 2,
    });
    expect(await vencimentos(s.description)).toEqual([
      "2027-01-10",
      "2027-04-10",
    ]);
  });

  it("sem fim, a série segue como sempre", async () => {
    today("2027-01-05");
    const s = await serie("2027-01-10");
    expect(await vencimentos(s.description)).toHaveLength(12);
    expect(s.recurrenceEndDate).toBeNull();
  });

  it("encurtar vale para a série inteira, não cancela nada e informa a sobra", async () => {
    today("2027-01-05");
    const s = await serie("2027-01-10");
    const r = await updateInvoice(s.id, { recurrenceEndDate: "2027-09-30" });
    expect(r.occurrencesAfterEnd).toBe(3);
    const rows = await prisma.invoice.findMany({
      where: { description: s.description },
    });
    expect(rows).toHaveLength(12);
    expect(rows.every((i) => i.status === "PENDING")).toBe(true);
    expect(
      new Set(rows.map((i) => i.recurrenceEndDate?.toISOString().slice(0, 10))),
    ).toEqual(new Set(["2027-09-30"]));
    today("2027-12-15");
    await cron();
    expect(await vencimentos(s.description)).toHaveLength(12);
  });

  it("estender e tirar o fim retomam a série", async () => {
    today("2027-01-05");
    const s = await serie("2027-01-10", { recurrenceMaxOccurrences: 2 });
    await updateInvoice(s.id, { recurrenceMaxOccurrences: 4 });
    today("2027-02-15");
    await cron();
    expect((await vencimentos(s.description)).at(-1)).toBe("2027-04-10");
    const sem = await updateInvoice(s.id, {
      recurrenceEndDate: null,
      recurrenceMaxOccurrences: null,
    });
    expect(sem.recurrenceEndDate).toBeNull();
    expect(sem.recurrenceMaxOccurrences).toBeNull();
    today("2027-04-15");
    await cron();
    expect((await vencimentos(s.description)).at(-1)).toBe("2027-12-10");
  });

  it("parcelas editadas numa ocorrência do meio contam desde a primeira", async () => {
    today("2027-01-05");
    const s = await serie("2027-01-10");
    const meio = await prisma.invoice.findFirstOrThrow({
      where: { description: s.description, dueDate: new Date("2027-05-10") },
    });
    const r = await updateInvoice(meio.id, { recurrenceMaxOccurrences: 6 });
    expect(r.recurrenceEndDate?.slice(0, 10)).toBe("2027-06-30");
    expect(r.occurrencesAfterEnd).toBe(6);
  });

  it("recusa fim antes do primeiro vencimento e em título não recorrente", async () => {
    today("2027-01-05");
    await expect(
      serie("2027-01-10", { recurrenceEndDate: "2027-01-09" }),
    ).rejects.toThrow(/antes do primeiro vencimento/);
    const avulso = await serie("2027-01-10", { recurring: false });
    await expect(
      updateInvoice(avulso.id, { recurrenceMaxOccurrences: 3 }),
    ).rejects.toThrow(/só vale para cobrança recorrente/);
  });

  it("desligar a recorrência de uma ocorrência não tira o fim das outras", async () => {
    today("2027-01-05");
    const s = await serie("2027-01-10", { recurrenceMaxOccurrences: 3 });
    const r = await updateInvoice(s.id, { recurring: false });
    expect(r.recurrenceEndDate).toBeNull();
    expect(
      await prisma.invoice.count({
        where: { description: s.description, recurrenceMaxOccurrences: 3 },
      }),
    ).toBe(2);
  });

  it("mês coberto por avulso conta como parcela", async () => {
    today("2027-01-05");
    const description = `Parcelado ${randomUUID()}`;
    descriptions.push(description);
    const base = {
      type: "PAYABLE" as const,
      description,
      amount: 100,
    };
    await createInvoice({ ...base, dueDate: "2027-02-10", recurring: false });
    await createInvoice({
      ...base,
      dueDate: "2027-01-10",
      recurring: true,
      recurrenceMaxOccurrences: 3,
    });
    expect(await vencimentos(description)).toEqual([
      "2027-01-10",
      "2027-02-10",
      "2027-03-10",
    ]);
  });
});
