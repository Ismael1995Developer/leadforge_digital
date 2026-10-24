/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesmo
 * padrão de `repository.spawn-occurrence.integration.test.ts` (mesma
 * pasta): materialização recorrente real não dá pra provar com mock de
 * Prisma.
 *
 * Cobre `generateRecurringInvoices` (Fase 7.9D — observabilidade, sem mudar
 * comportamento): hoje uma falha na materialização de UMA fatura recorrente
 * interrompe o lote inteiro (propaga e para o `for`) — isso é preservado.
 * A falha é injetada em `addMonths` (`@backend/lib/shared/recurrence`), a única
 * dependência pura usada por `spawnNextOccurrence`/`materializeThroughYearEnd`
 * — evita mexer no Prisma real e mantém a semente criada por inserção direta
 * (sem passar pelo front-load de `createInvoice`, que geraria chamadas extras
 * a `addMonths` fora do que o teste quer medir).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.generateRecurringInvoices.integration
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
vi.mock("@backend/lib/observability/logger", () => ({
  logError: vi.fn(),
}));
vi.mock("@backend/lib/shared/recurrence", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/shared/recurrence")>();
  return { ...actual, addMonths: vi.fn(actual.addMonths) };
});

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { addMonths } from "@backend/lib/shared/recurrence";
import { logError } from "@backend/lib/observability/logger";
import { generateRecurringInvoices } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const addMonthsMock = addMonths as unknown as ReturnType<typeof vi.fn>;
const logErrorMock = logError as unknown as ReturnType<typeof vi.fn>;

const createdRecurringGroupIds: string[] = [];

/** Inserção direta (não via `createInvoice`) — a semente já nasce "devida"
 *  (dueDate no passado, recurringSpawned: false), sem disparar o front-load
 *  de materialização que `createInvoice` faria na criação. `recurringGroupId`
 *  próprio (como `createInvoice` normalmente atribui) — sem ele, as
 *  ocorrências materializadas por `spawnNextOccurrence` herdariam `null` e a
 *  limpeza abaixo não conseguiria encontrá-las depois do teste de sucesso. */
async function createDueSeed() {
  const recurringGroupId = randomUUID();
  createdRecurringGroupIds.push(recurringGroupId);
  const inv = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      type: "RECEIVABLE",
      description: `Mensalidade de teste ${randomUUID()}`,
      amount: 200,
      dueDate: new Date("2026-01-10"),
      recurring: true,
      recurringSpawned: false,
      recurrenceCadence: "MONTHLY",
      recurringGroupId,
      status: "PENDING",
    },
  });
  return inv;
}

afterEach(async () => {
  const groupIds = createdRecurringGroupIds.splice(0);
  if (groupIds.length) {
    await prisma.invoice.deleteMany({
      where: { recurringGroupId: { in: groupIds } },
    });
  }
  vi.clearAllMocks();
});

describe("generateRecurringInvoices — observabilidade (Fase 7.9D)", () => {
  it("1. sucesso: materializa normalmente, nenhum ERROR", async () => {
    await createDueSeed();

    const created = await generateRecurringInvoices(undefined, SPACE);

    expect(created).toBeGreaterThan(0);
    expect(logErrorMock).not.toHaveBeenCalled();
  });

  it("2. falha na materialização de uma fatura → propaga o MESMO erro (interrompe o lote, comportamento preservado), exatamente 1 ERROR com contexto", async () => {
    const seed = await createDueSeed();
    const failure = new Error("falha simulada na materialização");
    addMonthsMock.mockImplementationOnce(() => {
      throw failure;
    });

    await expect(generateRecurringInvoices(undefined, SPACE)).rejects.toThrow(
      "falha simulada na materialização",
    );

    expect(logErrorMock).toHaveBeenCalledTimes(1);
    const input = logErrorMock.mock.calls[0][0];
    expect(input.scope).toBe("financeiro");
    expect(input.action).toBe("recurring-invoice-generation");
    expect(input.space).toBe(SPACE);
    expect(input.error).toBe(failure);
    expect(input.metadata).toMatchObject({ invoiceId: seed.id });

    // Nada foi materializado a partir da semente que falhou — o lote parou.
    const occurrences = await prisma.invoice.findMany({
      where: { id: { not: seed.id }, description: seed.description },
    });
    expect(occurrences).toHaveLength(0);
  });

  it("3. falha do próprio logger (logError rejeita) não muda o erro relançado", async () => {
    await createDueSeed();
    addMonthsMock.mockImplementationOnce(() => {
      throw new Error("falha simulada");
    });
    logErrorMock.mockRejectedValueOnce(new Error("logger indisponível"));

    await expect(generateRecurringInvoices(undefined, SPACE)).rejects.toThrow(
      "falha simulada",
    );
  });

  it("4. nunca envia PII/secrets ao logger — só invoiceId/recurringGroupId/space", async () => {
    const seed = await createDueSeed();
    addMonthsMock.mockImplementationOnce(() => {
      throw new Error("falha simulada");
    });

    await expect(generateRecurringInvoices(undefined, SPACE)).rejects.toThrow();

    expect(logErrorMock).toHaveBeenCalledTimes(1);
    const input = logErrorMock.mock.calls[0][0];
    expect(Object.keys(input.metadata)).toEqual(
      expect.arrayContaining(["invoiceId"]),
    );
    expect(Object.keys(input.metadata).sort()).toEqual(
      ["invoiceId", "recurringGroupId"].sort(),
    );
    expect(input.metadata.invoiceId).toBe(seed.id);
  });
});
