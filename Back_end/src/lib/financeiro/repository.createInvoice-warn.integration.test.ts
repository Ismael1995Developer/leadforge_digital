/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesmo
 * padrão de `repository.generateRecurringInvoices.integration.test.ts`
 * (mesma pasta).
 *
 * Cobre os dois catches best-effort dentro de `createInvoice` (Fase 7.9E —
 * observabilidade, sem novo retry/status HTTP, sem virar ERROR/CRITICAL):
 * 1) materialização do restante da série recorrente falhando (a Invoice-
 *    semente já foi criada e continua válida sozinha — o retry natural via
 *    "Gerar recorrentes"/cron continua possível, sem mudança nenhuma);
 * 2) `recalcPricesForSpace` (recálculo best-effort do catálogo) falhando.
 *
 * Falha injetada em `addMonths` (materialização) e em `recalculateAllPrices`
 * (recálculo) — evita mexer no Prisma real, mesma técnica já usada no
 * arquivo irmão.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.createInvoice-warn.integration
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
  logWarn: vi.fn(),
}));
vi.mock("@backend/lib/shared/recurrence", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/shared/recurrence")>();
  return { ...actual, addMonths: vi.fn(actual.addMonths) };
});
vi.mock("@backend/lib/precifica/versioning", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/precifica/versioning")>();
  return {
    ...actual,
    recalculateAllPrices: vi.fn(actual.recalculateAllPrices),
  };
});

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { addMonths } from "@backend/lib/shared/recurrence";
import { recalculateAllPrices } from "@backend/lib/precifica/versioning";
import { logWarn } from "@backend/lib/observability/logger";
import { createInvoice } from "./repository";

const SPACE: SpaceId = "marketing";

const addMonthsMock = addMonths as unknown as ReturnType<typeof vi.fn>;
const recalcMock = recalculateAllPrices as unknown as ReturnType<typeof vi.fn>;
const logWarnMock = logWarn as unknown as ReturnType<typeof vi.fn>;

const createdRecurringGroupIds: string[] = [];

/** Despesa recorrente da EMPRESA (sem clientId) — dispara os dois caminhos:
 *  materialização (recurring: true) e recálculo (affectsOperationalCost).
 *  `recurringGroupId` é atribuído dentro de `createInvoice` (randomUUID) —
 *  só dá pra rastrear DEPOIS de criar, por isso a limpeza é por esse campo
 *  (não por `id`): as ocorrências materializadas herdam o mesmo grupo, mas
 *  têm `id` próprio. Vencimento em 2027 (ano futuro, fora da janela de
 *  `generateRecurringInvoices`) de propósito: esse cron varre TODAS as
 *  faturas "due" do espaço, e outro arquivo de integração
 *  (`repository.generateRecurringInvoices.integration.test.ts`) roda em
 *  paralelo contra o mesmo Postgres de dev — um vencimento no ano corrente
 *  faria as ocorrências materializadas aqui colidirem com aquele teste. */
async function createCompanyRecurringExpense() {
  const inv = await createInvoice(
    {
      type: "PAYABLE",
      description: `Assinatura de teste ${randomUUID()}`,
      amount: 90,
      dueDate: "2027-01-15",
      recurring: true,
      recurrenceCadence: "MONTHLY",
    },
    undefined,
    SPACE,
  );
  if (inv.recurringGroupId) {
    createdRecurringGroupIds.push(inv.recurringGroupId);
  }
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

describe("createInvoice — materialização recorrente (Fase 7.9E)", () => {
  it("1. materialização falha → 1 WARN com invoiceId/recurringGroupId/space/year, criação da semente não é afetada", async () => {
    addMonthsMock.mockImplementationOnce(() => {
      throw new Error("falha simulada na materialização");
    });

    const seed = await createCompanyRecurringExpense();

    expect(seed.id).toBeTruthy();
    const warnCalls = logWarnMock.mock.calls.filter(
      (c) => c[0].action === "recurring-materialization",
    );
    expect(warnCalls).toHaveLength(1);
    const input = warnCalls[0][0];
    expect(input.scope).toBe("financeiro");
    expect(input.space).toBe(SPACE);
    expect(input.metadata).toMatchObject({
      invoiceId: seed.id,
      recurringGroupId: seed.recurringGroupId,
      year: 2027,
    });

    // Retry natural continua possível: a semente existe e não materializou o
    // resto — igual ao comportamento de hoje, só com o WARN a mais.
    const spawned = await prisma.invoice.findMany({
      where: { recurringGroupId: seed.recurringGroupId, id: { not: seed.id } },
    });
    expect(spawned).toHaveLength(0);
    // Timeout maior que o padrão (5s): sob a suíte completa, com dezenas de
    // testes de integração concorrentes no mesmo Postgres de dev, a
    // contenção de conexão/lock pode empurrar esta consulta além do padrão
    // mesmo sem nenhum problema na lógica (mesmo padrão de
    // repository.spawn-occurrence.integration.test.ts, teste 3).
  }, 15_000);

  it("2. materialização com sucesso → nenhum WARN de recurring-materialization", async () => {
    const seed = await createCompanyRecurringExpense();

    const warnCalls = logWarnMock.mock.calls.filter(
      (c) => c[0].action === "recurring-materialization",
    );
    expect(warnCalls).toHaveLength(0);
    expect(seed.id).toBeTruthy();
  });

  it("3. falha do próprio logger (logWarn rejeita) não altera a criação da fatura", async () => {
    addMonthsMock.mockImplementationOnce(() => {
      throw new Error("falha simulada");
    });
    logWarnMock.mockRejectedValueOnce(new Error("logger indisponível"));

    const seed = await createCompanyRecurringExpense();
    expect(seed.id).toBeTruthy();
  });
});

describe("createInvoice — recálculo de preços (Fase 7.9E)", () => {
  it("4. recalculateAllPrices lança (best-effort) → 1 WARN, criação da fatura não é afetada", async () => {
    recalcMock.mockRejectedValueOnce(new Error("falha simulada no recálculo"));

    const seed = await createCompanyRecurringExpense();

    expect(seed.id).toBeTruthy();
    const warnCalls = logWarnMock.mock.calls.filter(
      (c) => c[0].action === "price-recalculation",
    );
    expect(warnCalls).toHaveLength(1);
    const input = warnCalls[0][0];
    expect(input.scope).toBe("financeiro");
    expect(input.space).toBe(SPACE);
  });

  it("5. metadata não inclui PII/secrets — só campos de contexto", async () => {
    addMonthsMock.mockImplementationOnce(() => {
      throw new Error("falha simulada");
    });
    recalcMock.mockRejectedValueOnce(new Error("falha simulada"));

    await createCompanyRecurringExpense();

    const allWarnMetadata = logWarnMock.mock.calls.map((c) =>
      JSON.stringify(c[0]),
    );
    for (const serialized of allWarnMetadata) {
      expect(serialized).not.toContain("@");
    }
  });
});
