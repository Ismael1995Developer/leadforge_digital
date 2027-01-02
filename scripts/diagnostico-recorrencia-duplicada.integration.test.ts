import { randomUUID } from "crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../test/guard-database";
import { findRecurringDuplicates } from "./diagnostico-recorrencia-duplicada";

requireTestDatabaseUrl();

const TENANT = `diag-${randomUUID().slice(0, 8)}`;
const GROUP = randomUUID();

afterAll(() => prisma.invoice.deleteMany({ where: { tenantId: TENANT } }));

const grava = (
  dueDate: string,
  over: Partial<Prisma.InvoiceUncheckedCreateInput> = {},
) =>
  prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: "particular",
      type: "PAYABLE",
      description: "Despesa de exemplo",
      amount: "10.00",
      dueDate: new Date(dueDate),
      ...over,
    },
  });
const serie = { recurring: true, recurringGroupId: GROUP };

describe("diagnóstico de recorrência duplicada", () => {
  it("separa o que fica, o que sobra e o que precisa de decisão, sem gravar", async () => {
    await grava("2027-01-10", serie);
    const fica = await grava("2027-02-10");
    const sobra = await grava("2027-02-10", { ...serie, status: "CANCELLED" });
    await grava("2027-03-10", serie);
    await grava("2027-03-12");
    await grava("2027-04-10", serie);
    const avulsoCancelado = await grava("2027-04-11", { status: "CANCELLED" });
    await grava("2027-05-10", { ...serie, status: "CANCELLED" });
    const antes = await prisma.invoice.findMany({
      where: { tenantId: TENANT },
      orderBy: { id: "asc" },
    });

    const report = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return findRecurringDuplicates(tx, {
        tenantId: TENANT,
        space: "particular",
        from: new Date("2027-01-01"),
        to: new Date("2027-12-31"),
      });
    });

    expect(report.months.map((m) => m.month)).toEqual([
      "2027-02",
      "2027-03",
      "2027-04",
    ]);
    const todos = report.months.flatMap((m) => m.titles);
    const de = (id: string) => todos.find((t) => t.id === id);
    expect(de(fica.id)).toMatchObject({ origin: "avulso", suggestion: "fica" });
    expect(de(sobra.id)).toMatchObject({
      origin: "serie",
      suggestion: "sobra",
    });
    expect(de(avulsoCancelado.id)).toMatchObject({
      origin: "avulso",
      suggestion: "sobra",
    });
    expect(report.months[1].titles.map((t) => t.suggestion)).toEqual([
      "decidir",
      "decidir",
    ]);
    expect(report.endedByCancelledTail).toEqual([GROUP]);
    expect(JSON.stringify(report)).not.toContain("Despesa de exemplo");
    expect(
      await prisma.invoice.findMany({
        where: { tenantId: TENANT },
        orderBy: { id: "asc" },
      }),
    ).toEqual(antes);
  });
});
