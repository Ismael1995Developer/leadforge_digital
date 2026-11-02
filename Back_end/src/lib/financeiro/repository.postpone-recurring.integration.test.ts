/**
 * Teste de INTEGRAÇÃO (Postgres de teste real) do "Adiar" numa série
 * recorrente do motor genérico — Bug-008.
 *
 * Bug reproduzido aqui (desde b32bbf8b): `postponeInvoice` gravava
 * `recurringSpawned: false` em qualquer fatura. Numa série já materializada
 * até dezembro, adiar uma ocorrência do meio fazia dela uma "cauda" de novo,
 * e a rodada seguinte do cron (ou o botão "Gerar recorrentes") recriava todas
 * as ocorrências seguintes, que já existiam — faturas em dobro até dezembro.
 *
 * Relógio e semeadura iguais aos de
 * `repository.recurrence-year-rollover.integration.test.ts`.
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

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { generateRecurringInvoices, postponeInvoice } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const ESCOPO = { tenantId: TENANT_ID, canSeeSensitive: true };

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

/** Congela "hoje" (só o Date); chamar de novo avança o relógio. */
function today(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

/** Cauda de uma série recorrente mensal ainda sem sucessor. */
async function seriesTail(dueDate: string) {
  const recurringGroupId = randomUUID();
  createdGroupIds.push(recurringGroupId);
  return prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      type: "PAYABLE",
      description: `Aluguel adiado ${recurringGroupId}`,
      amount: "1500.00",
      dueDate: new Date(`${dueDate}T00:00:00.000Z`),
      recurring: true,
      recurringSpawned: false,
      recurrenceCadence: "MONTHLY",
      recurringGroupId,
      status: "PENDING",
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

describe("Adiar numa série recorrente", () => {
  it("adiar uma ocorrência do meio da série não recria as seguintes", async () => {
    const seed = await seriesTail("2026-03-10");
    today("2026-03-15T12:00:00.000Z");
    await runCron();
    const materializada = await dueDays(seed.recurringGroupId!);
    expect(materializada).toHaveLength(10); // março..dezembro

    const adiada = await postponeInvoice(seed.id, ESCOPO);
    expect(adiada.dueDate.slice(0, 10)).toBe("2026-04-10");

    // Abril: o cron roda como todo mês (e o botão pode ser clicado de novo).
    today("2026-04-15T12:00:00.000Z");
    await runCron();
    await runCron();

    expect(await dueDays(seed.recurringGroupId!)).toEqual([
      "2026-04-10", // a adiada
      "2026-04-10",
      "2026-05-10",
      "2026-06-10",
      "2026-07-10",
      "2026-08-10",
      "2026-09-10",
      "2026-10-10",
      "2026-11-10",
      "2026-12-10",
    ]);
  });

  it("adiar a cauda (ainda sem sucessora) mantém a série andando", async () => {
    const tail = await seriesTail("2026-12-10");
    await postponeInvoice(tail.id, ESCOPO);

    today("2027-01-15T12:00:00.000Z");
    await runCron();

    const dias = await dueDays(tail.recurringGroupId!);
    expect(dias.at(0)).toBe("2027-01-10");
    expect(dias.at(1)).toBe("2027-02-10");
    expect(dias.at(-1)).toBe("2027-12-10");
    expect(new Set(dias).size).toBe(dias.length);
  });
});
