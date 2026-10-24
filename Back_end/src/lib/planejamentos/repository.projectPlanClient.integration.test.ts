/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `repository.timer.integration.test.ts` (lib/tarefas).
 *
 * Cobre ProjectPlan.clientId (Rodada 3, §13 "CLIENTE" itens 1-4):
 * projeto sem cliente é válido (projeto interno), projeto aceita cliente do
 * MESMO tenant+space, e recusa cross-space/cross-tenant — mesma regra de
 * `assertClientInSpace` (lib/tarefas/repository.ts), reescrita aqui como
 * `assertClientBelongsToSpace` pra não fechar um ciclo de import.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.projectPlanClient.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  const { getSpace } = await import("@backend/lib/spaces/config");
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("myfamily"),
    getActiveSpace: vi.fn().mockResolvedValue(getSpace("myfamily")),
  };
});
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpaceId, getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { BadRequestError } from "@backend/lib/api";
import { createProjectFromWorkspace } from "./workspace-repository";
import type { CreateProjectWorkspaceInput } from "./validation";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";
const OTHER_TENANT = "outro-tenant";

function resetContextMocks() {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
}
beforeEach(resetContextMocks);

const createdPlanIds: string[] = [];
const createdClientIds: string[] = [];

function baseInput(
  overrides: Partial<CreateProjectWorkspaceInput> = {},
): CreateProjectWorkspaceInput {
  return {
    name: `Projeto cliente-teste ${randomUUID()}`,
    startDate: "2026-06-01",
    endDate: "2026-06-15",
    planningMinutes: 120,
    betaReserveMinutes: 60,
    ...overrides,
  } as CreateProjectWorkspaceInput;
}

async function createClient(
  overrides: { tenantId?: string; space?: SpaceId } = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: overrides.tenantId ?? TENANT_ID,
      space: overrides.space ?? SPACE,
      companyName: `Cliente teste ${randomUUID()}`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

afterEach(async () => {
  const planIds = createdPlanIds.splice(0);
  if (planIds.length) {
    await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  }
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  vi.restoreAllMocks();
  resetContextMocks();
});

describe("ProjectPlan.clientId — Rodada 3 (Cliente no Projeto)", () => {
  it("1. projeto SEM clientId é válido — projeto interno", async () => {
    const plan = await createProjectFromWorkspace(baseInput());
    createdPlanIds.push(plan.id);

    const row = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
      select: { clientId: true },
    });
    expect(row.clientId).toBeNull();
  });

  it("2. projeto aceita Client do MESMO tenant+space", async () => {
    const client = await createClient();
    const plan = await createProjectFromWorkspace(
      baseInput({ clientId: client.id }),
    );
    createdPlanIds.push(plan.id);

    const row = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
      select: { clientId: true },
    });
    expect(row.clientId).toBe(client.id);
  });

  it("3. cross-space é recusado (client de outro space, mesmo tenant)", async () => {
    const client = await createClient({ space: "marketing" });
    await expect(
      createProjectFromWorkspace(baseInput({ clientId: client.id })),
    ).rejects.toThrow(BadRequestError);
  });

  it("4. cross-tenant é recusado (client de outro tenant, mesmo space)", async () => {
    const client = await createClient({ tenantId: OTHER_TENANT });
    await expect(
      createProjectFromWorkspace(baseInput({ clientId: client.id })),
    ).rejects.toThrow(BadRequestError);
  });

  it("client id inexistente é recusado (defesa em profundidade — mesma mensagem, não vaza qual dos casos)", async () => {
    await expect(
      createProjectFromWorkspace(baseInput({ clientId: "cuid-inexistente" })),
    ).rejects.toThrow(BadRequestError);
  });

  it("client soft-deletado é recusado", async () => {
    const client = await createClient();
    await prisma.client.update({
      where: { id: client.id },
      data: { deletedAt: new Date() },
    });
    await expect(
      createProjectFromWorkspace(baseInput({ clientId: client.id })),
    ).rejects.toThrow(BadRequestError);
  });
});
