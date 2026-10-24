import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

/** Promise comum "disfarçada" de PrismaPromise só pra satisfazer o tipo do
 *  parâmetro em teste — o mock de `$transaction` abaixo não distingue. */
function fakeOp<T>(value: T): Prisma.PrismaPromise<T> {
  return Promise.resolve(value) as unknown as Prisma.PrismaPromise<T>;
}

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    client: { updateMany: vi.fn() },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}));

vi.mock("@backend/lib/comercial/eventos", () => ({
  logCommercialEvent: vi.fn(),
}));

import { prisma } from "@backend/lib/prisma";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { applyWonTransitionSideEffects } from "./wonTransition";

const updateMany = prisma.client.updateMany as unknown as ReturnType<
  typeof vi.fn
>;
const transaction = prisma.$transaction as unknown as ReturnType<typeof vi.fn>;
const logEvent = logCommercialEvent as unknown as ReturnType<typeof vi.fn>;

const dealUpdateResult = { id: "deal-1", stage: "WON" };

function baseParams(
  overrides: Partial<Parameters<typeof applyWonTransitionSideEffects>[0]> = {},
) {
  return {
    tenantId: "leadforge",
    space: "marketing" as const,
    dealId: "deal-1",
    dealTitle: "LeadForge Presence — Empresa Teste",
    clientId: "client-1",
    dealOperations: [fakeOp(dealUpdateResult)],
    userId: "user-1",
    ...overrides,
  };
}

describe("applyWonTransitionSideEffects", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ativa o cliente Lead → Ativo na mesma transação do Deal, escopado por tenant/space, e registra o evento", async () => {
    updateMany.mockResolvedValue({ count: 1 });

    const results = await applyWonTransitionSideEffects(baseParams());

    // A mesma chamada a $transaction recebeu a atualização do Deal E do Client.
    expect(transaction).toHaveBeenCalledTimes(1);
    const [ops] = transaction.mock.calls[0] as [unknown[]];
    expect(ops).toHaveLength(2);

    // tenantId/space escopam a atualização (revisão pós-#245) — defesa em
    // profundidade contra um soft-FK (Deal.clientId, sem @relation) apontando
    // pro escopo errado; nunca confia só no id.
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: "client-1",
        tenantId: "leadforge",
        space: "marketing",
        status: { in: ["LEAD", "NEGOTIATION"] },
      },
      data: { status: "ACTIVE" },
    });
    expect(results.results[0]).toBe(dealUpdateResult);
    expect(results.clientActivated).toBe(true);
    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "deal.client_activated",
        dealId: "deal-1",
        metadata: { kickoffRequired: true, kickoffVersion: 1 },
      }),
    );
  });

  it("repassa proposalId (quando o chamador tem) no campo PRÓPRIO do evento (nunca dentro de metadata, correção pós-#294 item 9) — âncora que a reconciliação usa pra reconstruir a origem do Kickoff", async () => {
    updateMany.mockResolvedValue({ count: 1 });

    await applyWonTransitionSideEffects(
      baseParams({ proposalId: "proposal-1" }),
    );

    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "deal.client_activated",
        proposalId: "proposal-1",
        metadata: { kickoffRequired: true, kickoffVersion: 1 },
      }),
    );
  });

  it("sem proposalId, o campo do evento fica undefined (nunca grava um valor inventado)", async () => {
    updateMany.mockResolvedValue({ count: 1 });

    await applyWonTransitionSideEffects(baseParams());

    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "deal.client_activated",
        proposalId: undefined,
        metadata: { kickoffRequired: true, kickoffVersion: 1 },
      }),
    );
  });

  it("cliente em NEGOTIATION também vira Ativo — não é só LEAD que pré-converte", async () => {
    updateMany.mockResolvedValue({ count: 1 });

    await applyWonTransitionSideEffects(baseParams());

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ["LEAD", "NEGOTIATION"] },
        }),
      }),
    );
  });

  it("cliente já Ativo permanece Ativo — nenhuma linha afetada, nenhum evento de ativação, clientActivated=false", async () => {
    // O `where` não bate com um cliente já ACTIVE — a query real devolveria
    // count: 0 sem levantar erro.
    updateMany.mockResolvedValue({ count: 0 });

    const result = await applyWonTransitionSideEffects(baseParams());

    expect(updateMany).toHaveBeenCalled();
    expect(result.clientActivated).toBe(false);
    expect(logEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "deal.client_activated" }),
    );
  });

  it("PAUSED/CANCELLED nunca entram no `where` — o filtro por status nunca os inclui", async () => {
    // Prova estrutural (unitária, sem banco): o `where` que a função monta
    // literalmente não tem como bater com PAUSED/CANCELLED — a integração
    // real (accept.integration.test.ts) prova o efeito ponta a ponta.
    updateMany.mockResolvedValue({ count: 0 });

    await applyWonTransitionSideEffects(baseParams());

    const [{ where }] = updateMany.mock.calls[0] as [
      { where: { status: { in: string[] } } },
    ];
    expect(where.status.in).not.toContain("PAUSED");
    expect(where.status.in).not.toContain("CANCELLED");
  });

  it("negócio sem cliente vinculado: não chama updateMany e registra aviso acionável (não falha silenciosamente)", async () => {
    const results = await applyWonTransitionSideEffects(
      baseParams({ clientId: null }),
    );

    expect(updateMany).not.toHaveBeenCalled();
    // Sem client update, a transação roda só com as operações do Deal.
    const [ops] = transaction.mock.calls[0] as [unknown[]];
    expect(ops).toHaveLength(1);
    expect(results.results[0]).toBe(dealUpdateResult);
    expect(results.clientActivated).toBe(false);

    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "deal.won_missing_client",
        dealId: "deal-1",
      }),
    );
  });

  it("preserva as operações de reordenação do Kanban na mesma transação", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    const reorderOp = fakeOp({ id: "deal-2", position: 0 });

    await applyWonTransitionSideEffects(
      baseParams({ dealOperations: [fakeOp(dealUpdateResult), reorderOp] }),
    );

    const [ops] = transaction.mock.calls[0] as [unknown[]];
    // Deal + reorder + client = 3 operações na mesma transação.
    expect(ops).toHaveLength(3);
  });
});
