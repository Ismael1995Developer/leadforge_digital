/**
 * Teste de INTEGRAÇÃO (Postgres de teste real) — "Adiar" numa fatura de série
 * recorrente GENÉRICA não pode recriar competências que já existem.
 *
 * Bug (auditoria 2026-10-22): `postponeInvoice` zerava `recurringSpawned` e o
 * cron (`generateRecurringInvoices`) gerava de novo todos os meses seguintes
 * até dezembro, duplicando despesas e inflando o custo operacional.
 *
 * Só o `Date` é falseado (é por ele que o cron decide o que "já chegou").
 * A série do ciclo de vida (4C) tem testes próprios em
 * `ciclo-vida/recorrencia.integration.test.ts`.
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});

import type { Prisma, Recurrence } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { SpaceId } from "@/lib/spaces/config";
import { generateRecurringInvoices, postponeInvoice } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const SCOPE = { tenantId: TENANT_ID, canSeeSensitive: true };

const createdGroupIds: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  const groupIds = createdGroupIds.splice(0);
  if (groupIds.length) {
    await prisma.invoice.deleteMany({
      where: { recurringGroupId: { in: groupIds } },
    });
  }
});

function today(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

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
      description: `Recorrente adiar ${recurringGroupId}`,
      amount: "100.00",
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

const dueDays = async (recurringGroupId: string) =>
  (
    await prisma.invoice.findMany({
      where: { recurringGroupId, deletedAt: null },
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
    })
  ).map((i) => i.dueDate.toISOString().slice(0, 10));

const runCron = () => generateRecurringInvoices(undefined, SPACE);

/** Série mensal materializada até dezembro (como o front-load faz). */
async function materializedYear() {
  const seed = await seriesTail("2026-01-15");
  today("2026-01-10T12:00:00.000Z");
  await runCron();
  const days = await dueDays(seed.recurringGroupId!);
  expect(days).toHaveLength(12);
  return { seed, groupId: seed.recurringGroupId! };
}

describe("Adiar em recorrente genérica", () => {
  it("adiar a 1ª ocorrência + cron + cron: nenhuma competência é recriada", async () => {
    const { seed, groupId } = await materializedYear();

    await postponeInvoice(seed.id, SCOPE);
    const afterPostpone = await dueDays(groupId);
    expect(afterPostpone).toHaveLength(12);

    today("2026-02-10T12:00:00.000Z");
    await runCron();
    await runCron();
    expect(await dueDays(groupId)).toEqual(afterPostpone);

    today("2026-07-10T12:00:00.000Z");
    await runCron();
    expect(await dueDays(groupId)).toEqual(afterPostpone);
  });

  it("adiar a CAUDA ainda sem sucessor desloca a série e gera um único sucessor", async () => {
    const tail = await seriesTail("2026-03-15");
    await postponeInvoice(tail.id, SCOPE); // → 15/04

    today("2026-04-10T12:00:00.000Z");
    await runCron();
    const once = await dueDays(tail.recurringGroupId!);
    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual(once);
    expect(once.slice(0, 3)).toEqual([
      "2026-04-15",
      "2026-05-15",
      "2026-06-15",
    ]);
  });

  it("dezembro → janeiro: adiar a cauda de dezembro não duplica janeiro", async () => {
    const tail = await seriesTail("2026-12-15");
    await postponeInvoice(tail.id, SCOPE); // → 15/01/2027

    today("2027-01-10T12:00:00.000Z");
    await runCron();
    const once = await dueDays(tail.recurringGroupId!);
    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual(once);
    // Janeiro (adiada) + fevereiro..dezembro de 2027, cada competência uma vez.
    expect(once).toHaveLength(12);
    expect(new Set(once).size).toBe(12);
    expect(once[0]).toBe("2027-01-15");
  });

  it("anual: adiar e rodar o cron duas vezes cria uma só ocorrência", async () => {
    const tail = await seriesTail("2026-06-10", {
      recurrenceCadence: "YEARLY",
    });
    await postponeInvoice(tail.id, SCOPE); // → 10/07/2026

    today("2026-07-05T12:00:00.000Z");
    await runCron();
    await runCron();
    expect(await dueDays(tail.recurringGroupId!)).toEqual([
      "2026-07-10",
      "2027-07-10",
    ]);
  });

  it("estado legado (recurringSpawned=false com sucessor existente): o cron não recria", async () => {
    const { seed, groupId } = await materializedYear();
    const before = await dueDays(groupId);
    // Reproduz o dano que o bug antigo deixou no banco.
    await prisma.invoice.update({
      where: { id: seed.id },
      data: { recurringSpawned: false },
    });

    await runCron();
    await runCron();
    expect(await dueDays(groupId)).toEqual(before);
  });

  it("duas execuções concorrentes sobre o estado legado não duplicam", async () => {
    const { seed, groupId } = await materializedYear();
    const before = await dueDays(groupId);
    await prisma.invoice.update({
      where: { id: seed.id },
      data: { recurringSpawned: false },
    });

    await Promise.allSettled([runCron(), runCron()]);
    expect(await dueDays(groupId)).toEqual(before);
  });

  it("competência cancelada não é recriada", async () => {
    const { seed, groupId } = await materializedYear();
    const [, feb] = await prisma.invoice.findMany({
      where: { recurringGroupId: groupId },
      orderBy: { dueDate: "asc" },
    });
    await prisma.invoice.update({
      where: { id: feb.id },
      data: { status: "CANCELLED" },
    });
    await prisma.invoice.update({
      where: { id: seed.id },
      data: { recurringSpawned: false },
    });

    await runCron();
    expect(await dueDays(groupId)).toHaveLength(12);
  });

  it("fatura paga fica intacta pelo cron", async () => {
    const { seed, groupId } = await materializedYear();
    await prisma.invoice.update({
      where: { id: seed.id },
      data: { status: "PAID", paidAt: new Date("2026-01-14T00:00:00.000Z") },
    });
    await runCron();
    const row = await prisma.invoice.findUniqueOrThrow({
      where: { id: seed.id },
    });
    expect(row.status).toBe("PAID");
    expect(row.dueDate.toISOString().slice(0, 10)).toBe("2026-01-15");
    expect(await dueDays(groupId)).toHaveLength(12);
  });
});
