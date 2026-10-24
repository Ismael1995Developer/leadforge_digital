/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * PR12 (auditoria §26, teste obrigatório): `createProposalFollowUps` e
 * `completeDealFollowUp` continuam gerando Tasks COMMERCIAL (pré-venda),
 * mesmo carregando `proposalId`/`clientId` — nunca operacionais. Uma
 * Proposal que era SENT quando o follow-up nasceu e depois virou ACCEPTED
 * NÃO reclassifica a Task histórica.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- follow-up.workcontext.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { createProposalFollowUps, completeDealFollowUp } from "./follow-up";
import { updateTask } from "@backend/lib/tarefas/repository";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Cliente follow-up ${randomUUID()}`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestProposal(clientId: string) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      shareToken: randomUUID(),
      title: `Proposta de teste (follow-up) ${randomUUID()}`,
      items: [] as unknown as Prisma.InputJsonValue,
      total: 500,
      status: "SENT",
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

afterEach(async () => {
  const proposalIds = createdProposalIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  if (proposalIds.length) {
    await prisma.task.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
    await prisma.proposalFollowUp.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
    await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  }
  for (const clientId of clientIds) {
    await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
  }
});

describe("createProposalFollowUps — nunca operacional (PR12 §26)", () => {
  it("proposalId presente, type default TASK, clientId incidental → cria com workContext COMMERCIAL, nunca CLIENT_OPERATIONAL", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);

    const created = await createProposalFollowUps(proposal.id, {
      sentAt: new Date(),
    });
    expect(created).toBe(4);

    const tasks = await prisma.task.findMany({
      where: { proposalId: proposal.id },
    });
    expect(tasks).toHaveLength(4);
    for (const task of tasks) {
      expect(task.workContext).toBe("COMMERCIAL");
      expect(task.type).toBe("TASK");
    }
  });

  it("editar essa Task depois continua permitido — nunca exige Client mesmo sendo COMMERCIAL", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    await createProposalFollowUps(proposal.id, { sentAt: new Date() });
    const [task] = await prisma.task.findMany({
      where: { proposalId: proposal.id },
      take: 1,
    });

    const updated = await updateTask(
      task.id,
      { title: "Follow-up editado manualmente" },
      SPACE,
    );
    expect(updated.title).toBe("Follow-up editado manualmente");
    expect(updated.workContext).toBe("COMMERCIAL");
  });

  it("Proposal muda de SENT para ACCEPTED DEPOIS: a Task histórica de follow-up NÃO passa a exigir Client nem reclassifica sozinha", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    await createProposalFollowUps(proposal.id, { sentAt: new Date() });
    const [task] = await prisma.task.findMany({
      where: { proposalId: proposal.id },
      take: 1,
    });
    expect(task.workContext).toBe("COMMERCIAL");

    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { status: "ACCEPTED" },
    });

    // Reler a Task depois da mudança de status da Proposal — continua
    // exatamente como estava, nunca "virou" CLIENT_OPERATIONAL sozinha.
    const taskAfter = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(taskAfter.workContext).toBe("COMMERCIAL");

    // E continua editável sem exigir Client, mesmo com a Proposal já ACCEPTED.
    const updated = await updateTask(
      task.id,
      { title: "Editado pós-ACCEPTED" },
      SPACE,
    );
    expect(updated.title).toBe("Editado pós-ACCEPTED");
  });
});

describe("completeDealFollowUp — continuação também COMMERCIAL (PR12 §7)", () => {
  it("próxima tentativa criada ao concluir um follow-up: workContext COMMERCIAL, nunca herdado como operacional", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    await createProposalFollowUps(proposal.id, { sentAt: new Date() });
    const [task] = await prisma.task.findMany({
      where: { proposalId: proposal.id },
      orderBy: { position: "asc" },
      take: 1,
    });

    const result = await completeDealFollowUp(task.id, {
      result: "PEDIU_RETORNO_DEPOIS",
      nextFollowUpAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
    });
    expect(result.nextTaskId).toBeTruthy();

    const nextTask = await prisma.task.findUniqueOrThrow({
      where: { id: result.nextTaskId! },
    });
    expect(nextTask.workContext).toBe("COMMERCIAL");
  });
});
