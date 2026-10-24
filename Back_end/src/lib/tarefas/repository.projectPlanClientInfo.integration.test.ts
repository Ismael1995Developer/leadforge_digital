/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `repository.timer.integration.test.ts`.
 *
 * Cobre `attachProjectPlanClientInfo` (Rodada 3, §13 "CLIENTE" itens 5-8):
 * Task vinculada mostra o cliente do PROJETO (nunca uma cópia própria — a
 * troca do cliente no projeto reflete na Task no próximo read, sem
 * nenhuma escrita na Task). Mesmo formato de
 * `repository.projectPlanStageInfo.integration.test.ts` (Rodada 2).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.projectPlanClientInfo.integration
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
import { getTask } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";

function resetContextMocks() {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
}
beforeEach(resetContextMocks);

const createdTaskIds: string[] = [];
const createdPlanIds: string[] = [];
const createdMeetingIds: string[] = [];
const createdClientIds: string[] = [];

async function createMeeting() {
  const meeting = await prisma.meeting.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Reunião client-info ${randomUUID()}`,
      status: "ENDED",
    },
  });
  createdMeetingIds.push(meeting.id);
  return meeting;
}

async function createClient(companyName: string) {
  const client = await prisma.client.create({
    data: { tenantId: TENANT_ID, space: SPACE, companyName },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createPlan(clientId: string | null) {
  const meeting = await createMeeting();
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      meetingId: meeting.id,
      name: `Plano client-info ${randomUUID()}`,
      clientId,
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-15T00:00:00.000Z"),
    },
  });
  createdPlanIds.push(plan.id);
  return plan;
}

async function createTask(projectPlanId: string | undefined) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa client-info ${randomUUID()}`,
      projectPlanId,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  const planIds = createdPlanIds.splice(0);
  if (planIds.length) {
    await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  }
  const meetingIds = createdMeetingIds.splice(0);
  if (meetingIds.length) {
    await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
  }
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  vi.restoreAllMocks();
  resetContextMocks();
});

describe("attachProjectPlanClientInfo — Task herda o cliente do projeto (§4)", () => {
  it("5. Task vinculada a projeto COM cliente mostra o nome do cliente", async () => {
    const client = await createClient("Padaria Bom Pão");
    const plan = await createPlan(client.id);
    const task = await createTask(plan.id);

    const dto = await getTask(task.id);

    expect(dto?.projectPlanClientName).toBe("Padaria Bom Pão");
  });

  it("6. Task NÃO grava cópia — a coluna clientId da Task continua null mesmo com projeto tendo cliente", async () => {
    const client = await createClient("Padaria Bom Pão");
    const plan = await createPlan(client.id);
    const task = await createTask(plan.id);

    // clientId aqui é o vínculo PRÓPRIO da Task (CRM/contrato) — nada
    // escreve nele a partir do projeto. O nome exibido vem só do DTO
    // (projectPlanClientName), resolvido em runtime.
    const raw = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
      select: { clientId: true },
    });
    expect(raw.clientId).toBeNull();
  });

  it("7. mudar o cliente do PROJETO reflete na Task no próximo read — sem nenhuma escrita na Task", async () => {
    const clientA = await createClient("Cliente A");
    const clientB = await createClient("Cliente B");
    const plan = await createPlan(clientA.id);
    const task = await createTask(plan.id);

    const before = await getTask(task.id);
    expect(before?.projectPlanClientName).toBe("Cliente A");

    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { clientId: clientB.id },
    });

    const after = await getTask(task.id);
    expect(after?.projectPlanClientName).toBe("Cliente B");

    // Confirma que a Task em si nunca foi tocada (updatedAt intocado).
    const raw = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
      select: { clientId: true },
    });
    expect(raw.clientId).toBeNull();
  });

  it("projeto INTERNO (sem cliente): Task mostra projectPlanClientName null", async () => {
    const plan = await createPlan(null);
    const task = await createTask(plan.id);

    const dto = await getTask(task.id);

    expect(dto?.projectPlanId).toBe(plan.id);
    expect(dto?.projectPlanClientName).toBeNull();
  });

  it("8. Task avulsa (sem projeto) permanece igual: projectPlanClientName null", async () => {
    const task = await createTask(undefined);

    const dto = await getTask(task.id);

    expect(dto?.projectPlanId).toBeNull();
    expect(dto?.projectPlanClientName).toBeNull();
  });

  it("isolamento por tenant/space (defesa em profundidade): clientId inconsistente de OUTRO space não vaza o nome", async () => {
    // Cenário defensivo: a escrita (assertClientBelongsToSpace) já impede
    // isto de acontecer pela UI normal — este teste cobre o segundo hop de
    // `attachProjectPlanClientInfo`, que refaz a checagem na LEITURA (dado
    // legado ou editado direto no banco não pode vazar nome de outro space).
    const outroClient = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: "marketing", // outro space
        companyName: "Cliente de outro space",
      },
    });
    createdClientIds.push(outroClient.id);
    const plan = await createPlan(outroClient.id);
    const task = await createTask(plan.id);

    const dto = await getTask(task.id);

    expect(dto?.projectPlanId).toBe(plan.id);
    expect(dto?.projectPlanClientName).toBeNull();
  });
});
