/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `./repository.timer.integration.test.ts`.
 *
 * Cobre a política de Client obrigatório em Tasks operacionais (PR12):
 * `workContext` explícito, o override estrutural de `contractId` (nunca
 * burlável via PATCH), o estado FINAL avaliado em `updateTask` (nunca só o
 * PATCH recebido), `assertClientInSpace` com `deletedAt: null`, e a
 * consistência Deal↔Client quando os dois campos vêm juntos.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.workcontext.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { createTask, updateTask } from "./repository";
import type { TaskCreateInput } from "./validation";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue("marketing");
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(
  getSpace("marketing"),
);

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const OTHER_SPACE: SpaceId = "solar";

const createdTaskIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];

async function createTestClient(
  overrides: { space?: SpaceId; deletedAt?: Date | null } = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: overrides.space ?? SPACE,
      companyName: `Cliente workContext ${randomUUID()}`,
      deletedAt: overrides.deletedAt ?? null,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestDeal(clientId: string | null) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Negócio workContext ${randomUUID()}`,
      clientId,
      stage: "PROPOSAL_SENT",
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

function minimalInput(
  overrides: Partial<TaskCreateInput> = {},
): TaskCreateInput {
  return { title: `Tarefa workContext ${randomUUID()}`, ...overrides };
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  const dealIds = createdDealIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  for (const clientId of clientIds) {
    await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
  }
});

describe("createTask — política de Client obrigatório (PR12)", () => {
  it("1. CLIENT_OPERATIONAL + Client → aceita, persiste workContext", async () => {
    const client = await createTestClient();
    const task = await createTask(
      minimalInput({ workContext: "CLIENT_OPERATIONAL", clientId: client.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.workContext).toBe("CLIENT_OPERATIONAL");
    expect(task.clientId).toBe(client.id);
  });

  it("2. CLIENT_OPERATIONAL sem Client → rejeita", async () => {
    await expect(
      createTask(
        minimalInput({ workContext: "CLIENT_OPERATIONAL" }),
        undefined,
        SPACE,
      ),
    ).rejects.toThrow("Esta tarefa exige um cliente vinculado.");
  });

  it("3. contractId + workContext INTERNAL forjado + sem Client → rejeita (override nunca burlável)", async () => {
    await expect(
      createTask(
        {
          ...minimalInput({ workContext: "INTERNAL" }),
          contractId: "contract-1",
        },
        undefined,
        SPACE,
      ),
    ).rejects.toThrow("Esta tarefa exige um cliente vinculado.");
  });

  it("3b. contractId + workContext INTERNAL forjado + COM Client → aceita, mas persiste CLIENT_OPERATIONAL (nunca INTERNAL)", async () => {
    const client = await createTestClient();
    const task = await createTask(
      {
        ...minimalInput({ workContext: "INTERNAL", clientId: client.id }),
        contractId: "contract-2",
      },
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.workContext).toBe("CLIENT_OPERATIONAL");
  });

  it("4. comercial dealId-only, sem Client → aceita", async () => {
    const deal = await createTestDeal(null);
    const task = await createTask(
      minimalInput({ workContext: "COMMERCIAL", dealId: deal.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.clientId).toBeNull();
    expect(task.workContext).toBe("COMMERCIAL");
  });

  it("5. interna, sem Client/Deal → aceita", async () => {
    const task = await createTask(
      minimalInput({ workContext: "INTERNAL" }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.clientId).toBeNull();
    expect(task.workContext).toBe("INTERNAL");
  });

  it("6. Client soft-deletado → rejeita", async () => {
    const client = await createTestClient({ deletedAt: new Date() });
    await expect(
      createTask(
        minimalInput({
          workContext: "CLIENT_OPERATIONAL",
          clientId: client.id,
        }),
        undefined,
        SPACE,
      ),
    ).rejects.toThrow("Cliente inválido");
  });

  it("7. Client cross-tenant → rejeita", async () => {
    const crossTenantClient = await prisma.client.create({
      data: {
        tenantId: "outro-tenant",
        space: SPACE,
        companyName: `Cliente cross-tenant ${randomUUID()}`,
      },
    });
    try {
      await expect(
        createTask(
          minimalInput({
            workContext: "CLIENT_OPERATIONAL",
            clientId: crossTenantClient.id,
          }),
          undefined,
          SPACE,
        ),
      ).rejects.toThrow("Cliente inválido");
    } finally {
      await prisma.client.delete({ where: { id: crossTenantClient.id } });
    }
  });

  it("8. Client cross-space → rejeita", async () => {
    const otherSpaceClient = await createTestClient({ space: OTHER_SPACE });
    await expect(
      createTask(
        minimalInput({
          workContext: "CLIENT_OPERATIONAL",
          clientId: otherSpaceClient.id,
        }),
        undefined,
        SPACE,
      ),
    ).rejects.toThrow("Cliente inválido");
  });

  it("9. Deal.clientId diferente do Task.clientId → rejeita", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    const deal = await createTestDeal(otherClient.id);
    await expect(
      createTask(
        minimalInput({
          workContext: "CLIENT_OPERATIONAL",
          clientId: client.id,
          dealId: deal.id,
        }),
        undefined,
        SPACE,
      ),
    ).rejects.toThrow("O negócio vinculado pertence a outro cliente.");
  });

  it("9b. Deal sem clientId (pré-venda, ainda não convertido) + Task.clientId → aceita, sem conflito", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(null);
    const task = await createTask(
      minimalInput({
        workContext: "CLIENT_OPERATIONAL",
        clientId: client.id,
        dealId: deal.id,
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.clientId).toBe(client.id);
  });
});

describe("updateTask — estado final (PR12)", () => {
  it("10. remover Client de uma Task CLIENT_OPERATIONAL → rejeita", async () => {
    const client = await createTestClient();
    const task = await createTask(
      minimalInput({ workContext: "CLIENT_OPERATIONAL", clientId: client.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    await expect(
      updateTask(task.id, { clientId: null }, SPACE),
    ).rejects.toThrow("Esta tarefa exige um cliente vinculado.");
  });

  it("11. Task CLIENT_OPERATIONAL manual (sem contractId) → reclassificar pra INTERNAL e remover Client no MESMO update → aceita", async () => {
    const client = await createTestClient();
    const task = await createTask(
      minimalInput({ workContext: "CLIENT_OPERATIONAL", clientId: client.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    const updated = await updateTask(
      task.id,
      { workContext: "INTERNAL", clientId: null },
      SPACE,
    );
    expect(updated.workContext).toBe("INTERNAL");
    expect(updated.clientId).toBeNull();
  });

  it("12. Task com contractId: PATCH workContext=INTERNAL sem tocar clientId → persiste CLIENT_OPERATIONAL igual (override nunca sai)", async () => {
    const client = await createTestClient();
    const task = await createTask(
      { ...minimalInput({ clientId: client.id }), contractId: "contract-3" },
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.workContext).toBe("CLIENT_OPERATIONAL");

    const updated = await updateTask(
      task.id,
      { workContext: "INTERNAL", title: "Título editado" },
      SPACE,
    );
    expect(updated.workContext).toBe("CLIENT_OPERATIONAL");
    expect(updated.title).toBe("Título editado");
  });

  it("13. Task com contractId: PATCH clientId='' (tentar remover) → rejeita, mesmo sem tocar workContext", async () => {
    const client = await createTestClient();
    const task = await createTask(
      { ...minimalInput({ clientId: client.id }), contractId: "contract-4" },
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    await expect(
      updateTask(task.id, { clientId: null }, SPACE),
    ).rejects.toThrow("Esta tarefa exige um cliente vinculado.");
  });

  it("14. Task comercial (dealId-only) → PATCH de outro campo continua sem exigir Client", async () => {
    const deal = await createTestDeal(null);
    const task = await createTask(
      minimalInput({ workContext: "COMMERCIAL", dealId: deal.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    const updated = await updateTask(
      task.id,
      { title: "Follow-up atualizado" },
      SPACE,
    );
    expect(updated.clientId).toBeNull();
    expect(updated.workContext).toBe("COMMERCIAL");
  });

  it("15. Task legada (workContext null, sem contractId, sem clientId) continua editável sem exigir Client", async () => {
    // Simula dado legado: cria direto via prisma, sem passar por createTask
    // (workContext null é o estado de qualquer Task anterior ao PR12).
    const legacy = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: "Task legada pré-PR12",
        status: "BACKLOG",
      },
    });
    createdTaskIds.push(legacy.id);
    const updated = await updateTask(
      legacy.id,
      { title: "Task legada editada" },
      SPACE,
    );
    expect(updated.clientId).toBeNull();
    expect(updated.workContext).toBeNull();
  });

  it("16. Task legada com proposalId setado mas workContext null NÃO é tratada como operacional — continua editável sem Client", async () => {
    const legacy = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: "Follow-up legado pré-PR12",
        status: "TODO",
        proposalId: "proposal-legado-1",
      },
    });
    createdTaskIds.push(legacy.id);
    const updated = await updateTask(
      legacy.id,
      { title: "Follow-up legado editado" },
      SPACE,
    );
    expect(updated.clientId).toBeNull();
    expect(updated.workContext).toBeNull();
  });

  it("17. Client já vinculado ficou soft-deletado DEPOIS: editar outro campo (nunca o vínculo) continua permitido", async () => {
    const client = await createTestClient();
    const task = await createTask(
      minimalInput({ workContext: "CLIENT_OPERATIONAL", clientId: client.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    // Client fica inválido DEPOIS de já vinculado — cenário real de
    // histórico (correção pós-#295, item 1).
    await prisma.client.update({
      where: { id: client.id },
      data: { deletedAt: new Date() },
    });

    const updated = await updateTask(
      task.id,
      { title: "Título editado, Client não tocado" },
      SPACE,
    );
    expect(updated.title).toBe("Título editado, Client não tocado");
    expect(updated.clientId).toBe(client.id);
  });

  it("18. Tentar TROCAR para um Client soft-deletado → rejeita normalmente (o vínculo mudou de verdade)", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient({ deletedAt: new Date() });
    const task = await createTask(
      minimalInput({ workContext: "CLIENT_OPERATIONAL", clientId: client.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await expect(
      updateTask(task.id, { clientId: otherClient.id }, SPACE),
    ).rejects.toThrow("Cliente inválido");
  });
});

describe("createTask — Deal×Client fail-closed (correção pós-#295, item 6)", () => {
  it("19. Deal cross-tenant + Client local → rejeita (Deal não resolve em escopo)", async () => {
    const client = await createTestClient();
    const crossTenantDeal = await prisma.deal.create({
      data: {
        tenantId: "outro-tenant",
        space: SPACE,
        title: `Negócio cross-tenant ${randomUUID()}`,
        stage: "PROPOSAL_SENT",
      },
    });
    try {
      await expect(
        createTask(
          minimalInput({
            workContext: "CLIENT_OPERATIONAL",
            clientId: client.id,
            dealId: crossTenantDeal.id,
          }),
          undefined,
          SPACE,
        ),
      ).rejects.toThrow("Negócio inválido");
    } finally {
      await prisma.deal.delete({ where: { id: crossTenantDeal.id } });
    }
  });

  it("20. Deal cross-space + Client local → rejeita (Deal não resolve em escopo)", async () => {
    const client = await createTestClient();
    const crossSpaceDeal = await prisma.deal.create({
      data: {
        tenantId: TENANT_ID,
        space: OTHER_SPACE,
        title: `Negócio cross-space ${randomUUID()}`,
        stage: "PROPOSAL_SENT",
      },
    });
    createdDealIds.push(crossSpaceDeal.id);
    await expect(
      createTask(
        minimalInput({
          workContext: "CLIENT_OPERATIONAL",
          clientId: client.id,
          dealId: crossSpaceDeal.id,
        }),
        undefined,
        SPACE,
      ),
    ).rejects.toThrow("Negócio inválido");
  });
});

describe("updateTask — Deal×Client só revalida quando o vínculo muda (correção pós-#295, item 7)", () => {
  it("21. Task histórica com mismatch Deal×Client pré-existente: editar OUTRO campo continua permitido", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    const deal = await createTestDeal(otherClient.id);
    // Mismatch inserido DIRETO (simula dado legado anterior a esta
    // validação existir, ou uma inconsistência de dado real) — nunca
    // passa por `createTask`, que já rejeitaria isso hoje.
    const legacy = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: "Task histórica com Deal×Client inconsistente",
        status: "BACKLOG",
        clientId: client.id,
        dealId: deal.id,
      },
    });
    createdTaskIds.push(legacy.id);

    const updated = await updateTask(
      legacy.id,
      { title: "Editado sem tocar clientId/dealId" },
      SPACE,
    );
    expect(updated.title).toBe("Editado sem tocar clientId/dealId");
    expect(updated.clientId).toBe(client.id);
    expect(updated.dealId).toBe(deal.id);
  });

  it("22. Task histórica com mismatch Deal×Client: TROCAR o clientId revalida e rejeita (o vínculo mudou de verdade)", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    const thirdClient = await createTestClient();
    const deal = await createTestDeal(otherClient.id);
    const legacy = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: "Task histórica com Deal×Client inconsistente",
        status: "BACKLOG",
        clientId: client.id,
        dealId: deal.id,
      },
    });
    createdTaskIds.push(legacy.id);

    await expect(
      updateTask(legacy.id, { clientId: thirdClient.id }, SPACE),
    ).rejects.toThrow("O negócio vinculado pertence a outro cliente.");
  });
});

describe("updateTask — corrida real (correção pós-#295, item 2/3)", () => {
  it("23. workContext=INTERNAL+clientId=null CONCORRENTE com um PATCH só de título: estado final nunca é CLIENT_OPERATIONAL com clientId null", async () => {
    const client = await createTestClient();
    const task = await createTask(
      minimalInput({ workContext: "CLIENT_OPERATIONAL", clientId: client.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    const results = await Promise.allSettled([
      updateTask(task.id, { workContext: "INTERNAL", clientId: null }, SPACE),
      updateTask(task.id, { title: "Título concorrente" }, SPACE),
    ]);
    // As duas são individualmente válidas (nenhuma delas, sozinha, viola a
    // política) — ambas devem ter sucesso, só serializadas pelo lock.
    for (const r of results) {
      expect(r.status).toBe("fulfilled");
    }

    const final = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    // O estado proibido, seja qual for a ordem de execução real:
    expect(
      final.workContext === "CLIENT_OPERATIONAL" && final.clientId === null,
    ).toBe(false);
    // E o resultado pretendido pela chamada A sempre vence de verdade —
    // nunca é silenciosamente revertido pela chamada B (que nem tocava
    // esses campos).
    expect(final.workContext).toBe("INTERNAL");
    expect(final.clientId).toBeNull();
  });

  it("24. corrida inversa: PATCH só de título CONCORRENTE com workContext=INTERNAL+clientId=null — mesmo resultado, independente da ordem de disparo", async () => {
    const client = await createTestClient();
    const task = await createTask(
      minimalInput({ workContext: "CLIENT_OPERATIONAL", clientId: client.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    const results = await Promise.allSettled([
      updateTask(task.id, { title: "Título concorrente (invertido)" }, SPACE),
      updateTask(task.id, { workContext: "INTERNAL", clientId: null }, SPACE),
    ]);
    for (const r of results) {
      expect(r.status).toBe("fulfilled");
    }

    const final = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(
      final.workContext === "CLIENT_OPERATIONAL" && final.clientId === null,
    ).toBe(false);
    expect(final.workContext).toBe("INTERNAL");
    expect(final.clientId).toBeNull();
  });
});

describe("updateTask — origem server-side imutável (correção final #2, item 1/4/5)", () => {
  it("25. [A] proposta avulsa operacional (proposalId + CLIENT_OPERATIONAL + Client): PATCH tentando INTERNAL+clientId=null é rejeitado, contexto permanece operacional", async () => {
    const client = await createTestClient();
    const task = await createTask(
      {
        ...minimalInput({
          workContext: "CLIENT_OPERATIONAL",
          clientId: client.id,
        }),
        proposalId: "proposal-avulsa-1",
      },
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.workContext).toBe("CLIENT_OPERATIONAL");

    await expect(
      updateTask(task.id, { workContext: "INTERNAL", clientId: null }, SPACE),
    ).rejects.toThrow("Esta tarefa exige um cliente vinculado.");

    const unchanged = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(unchanged.workContext).toBe("CLIENT_OPERATIONAL");
    expect(unchanged.clientId).toBe(client.id);
  });

  it("26. [B] Kickoff avulso (type MEETING + proposalId + CLIENT_OPERATIONAL + Client): mesma proteção contra reclassificação", async () => {
    const client = await createTestClient();
    const task = await createTask(
      {
        ...minimalInput({
          workContext: "CLIENT_OPERATIONAL",
          clientId: client.id,
          type: "MEETING",
        }),
        proposalId: "proposal-kickoff-1",
      },
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await expect(
      updateTask(task.id, { workContext: "INTERNAL", clientId: null }, SPACE),
    ).rejects.toThrow("Esta tarefa exige um cliente vinculado.");

    const unchanged = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(unchanged.workContext).toBe("CLIENT_OPERATIONAL");
    expect(unchanged.clientId).toBe(client.id);
  });

  it("27. [C] ProposalFollowUp (proposalId + COMMERCIAL): tentativa de reclassificar não converte pra CLIENT_OPERATIONAL nem INTERNAL", async () => {
    const task = await createTask(
      {
        ...minimalInput({ workContext: "COMMERCIAL" }),
        proposalId: "proposal-followup-1",
      },
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.workContext).toBe("COMMERCIAL");

    const attempt1 = await updateTask(
      task.id,
      { workContext: "CLIENT_OPERATIONAL" },
      SPACE,
    );
    expect(attempt1.workContext).toBe("COMMERCIAL");

    const attempt2 = await updateTask(
      task.id,
      { workContext: "INTERNAL" },
      SPACE,
    );
    expect(attempt2.workContext).toBe("COMMERCIAL");
  });

  it("28. [E] INTERNAL + Client válido → mudar para CLIENT_OPERATIONAL sem tocar clientId → aceita (revalida o vínculo já existente sob a nova exigência)", async () => {
    const client = await createTestClient();
    const task = await createTask(
      minimalInput({ workContext: "INTERNAL", clientId: client.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    const updated = await updateTask(
      task.id,
      { workContext: "CLIENT_OPERATIONAL" },
      SPACE,
    );
    expect(updated.workContext).toBe("CLIENT_OPERATIONAL");
    expect(updated.clientId).toBe(client.id);
  });

  it("29. [F] INTERNAL + Client já soft-deletado → mudar para CLIENT_OPERATIONAL sem tocar clientId → rejeita (transição reabre a validação do vínculo já existente)", async () => {
    const client = await createTestClient();
    const task = await createTask(
      minimalInput({ workContext: "INTERNAL", clientId: client.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await prisma.client.update({
      where: { id: client.id },
      data: { deletedAt: new Date() },
    });

    await expect(
      updateTask(task.id, { workContext: "CLIENT_OPERATIONAL" }, SPACE),
    ).rejects.toThrow("Cliente inválido");
  });

  // [D] Task manual sem origem (CLIENT_OPERATIONAL → INTERNAL + remove Client
  // no mesmo update) já coberto pelo teste 11 acima — sem contractId/
  // proposalId, `origin` nunca trava, comportamento inalterado por esta
  // correção. [G] unrelated edit numa Task já operacional cujo Client foi
  // soft-deletado depois já coberto pelo teste 17 — `becomingOperational`
  // exige uma transição false→true; uma Task que já era operacional
  // (`currentRequiresClient` true) nunca cai nessa revalidação.
});
