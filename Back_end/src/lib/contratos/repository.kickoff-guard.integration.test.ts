/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `./repository.sign.integration.test.ts`.
 *
 * Correção pós-#294 (item 1, P1): `activateClientFromContract` e
 * `activateServicesForPaidProposal` tratavam QUALQUER Task com
 * `contractId`/`proposalId` como prova de que a ativação operacional já
 * tinha acontecido. A Task de Kickoff (PR11, `type: "MEETING"`) também
 * carrega esses campos como origem/rastreabilidade — sem excluir
 * `type: "MEETING"` do guard, um Kickoff nascido primeiro faria as duas
 * funções concluírem (errado) que o contrato/proposta já foi ativado,
 * pulando pra sempre a geração real de `ContractedService`/Tasks do
 * `ActivityTemplate`.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.kickoff-guard.integration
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
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@backend/lib/spaces/config";
import type { ContractDTO } from "./types";
import {
  createContract,
  markSentByShareToken,
  getContract,
  activateClientFromContract,
  activateServicesForPaidProposal,
  promoteClientOnContractSignature,
} from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const createdClientIds: string[] = [];
const createdServiceIds: string[] = [];
const createdActivityTemplateIds: string[] = [];
const createdProposalIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Guard Kickoff ${randomUUID()}`,
      email: `guard-${randomUUID()}@example.com`,
      personType: "PJ",
      cpfCnpj: "00000000000191",
      status: "ACTIVE",
    },
  });
  createdClientIds.push(client.id);
  return client;
}

/** Service real + 2 ActivityTemplate reais — gera um conjunto de Tasks. */
async function createTestServiceWithTemplates() {
  const service = await prisma.service.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      name: `Serviço de teste (guard kickoff) ${randomUUID()}`,
    },
  });
  createdServiceIds.push(service.id);

  const templates = await Promise.all(
    [0, 1].map((order) =>
      prisma.activityTemplate.create({
        data: {
          tenantId: TENANT_ID,
          serviceId: service.id,
          title: `Atividade ${order + 1} do serviço de teste`,
          dayOffset: order,
          order,
        },
      }),
    ),
  );
  createdActivityTemplateIds.push(...templates.map((t) => t.id));
  return service;
}

afterEach(async () => {
  const clientIds = createdClientIds.splice(0);
  const proposalIds = createdProposalIds.splice(0);
  const serviceIds = createdServiceIds.splice(0);
  const templateIds = createdActivityTemplateIds.splice(0);
  if (clientIds.length) {
    await prisma.task.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.contractedService.deleteMany({
      where: { clientId: { in: clientIds } },
    });
  }
  if (proposalIds.length) {
    await prisma.contract.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
    await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  }
  if (templateIds.length) {
    await prisma.activityTemplate.deleteMany({
      where: { id: { in: templateIds } },
    });
  }
  if (serviceIds.length) {
    await prisma.service.deleteMany({ where: { id: { in: serviceIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
});

describe("activateClientFromContract — guard exclui Task de Kickoff (correção pós-#294, item 1-A/1-C)", () => {
  it("existe SOMENTE Kickoff com contractId → ainda gera ContractedService + ActivityTemplate Tasks; retry depois é no-op", async () => {
    const client = await createTestClient();
    const service = await createTestServiceWithTemplates();
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        shareToken: randomUUID(),
        title: `Proposta de teste (guard kickoff) ${randomUUID()}`,
        items: [
          {
            kind: "service",
            refId: service.id,
            name: service.name,
            price: 500,
            billingType: "RECURRING",
          },
        ] as unknown as Prisma.InputJsonValue,
        total: 500,
        status: "ACCEPTED",
      },
    });
    createdProposalIds.push(proposal.id);

    const draft = await createContract(
      {
        proposalId: proposal.id,
        duration: "MONTHLY",
        startDate: todayStr(),
        autoRenew: true,
      },
      undefined,
      SPACE,
    );
    await markSentByShareToken(draft.shareToken as string);
    await prisma.contract.update({
      where: { id: draft.id },
      data: { status: "SIGNED", signedAt: new Date() },
    });
    const contract = await getContract(draft.id, SPACE);
    if (!contract) throw new Error("Contract não encontrado");

    // Kickoff-only: exatamente o que `ensureKickoffTask` criaria — MEETING,
    // clientId, contractId — SEM nenhuma Task operacional ainda.
    await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: `Agendar Kickoff — ${client.companyName}`,
        type: "MEETING",
        priority: "MEDIUM",
        status: "BACKLOG",
        clientId: client.id,
        contractId: contract.id,
      },
    });

    await activateClientFromContract(contract, SPACE);

    const contractedServices = await prisma.contractedService.findMany({
      where: { clientId: client.id, deletedAt: null },
    });
    expect(contractedServices).toHaveLength(1);

    const operationalTasks = await prisma.task.findMany({
      where: {
        contractId: contract.id,
        type: { not: "MEETING" },
        deletedAt: null,
      },
    });
    expect(operationalTasks).toHaveLength(2);
    // PR12: Tasks de ActivityTemplate (ativação real) sempre CLIENT_OPERATIONAL.
    for (const t of operationalTasks) {
      expect(t.workContext).toBe("CLIENT_OPERATIONAL");
    }

    const kickoffTasks = await prisma.task.findMany({
      where: { contractId: contract.id, type: "MEETING", deletedAt: null },
    });
    expect(kickoffTasks).toHaveLength(1);

    // Item 1-C: retry depois que a ativação operacional JÁ existe — no-op,
    // nunca duplica ContractedService nem as Tasks do ActivityTemplate.
    await activateClientFromContract(contract, SPACE);
    const contractedServicesAfterRetry =
      await prisma.contractedService.findMany({
        where: { clientId: client.id, deletedAt: null },
      });
    expect(contractedServicesAfterRetry).toHaveLength(1);
    const operationalTasksAfterRetry = await prisma.task.findMany({
      where: {
        contractId: contract.id,
        type: { not: "MEETING" },
        deletedAt: null,
      },
    });
    expect(operationalTasksAfterRetry).toHaveLength(2);
  });
});

describe("activateServicesForPaidProposal — guard exclui Task de Kickoff (correção pós-#294, item 1-B/1-C)", () => {
  it("existe SOMENTE Kickoff com proposalId → ainda gera ContractedService + ActivityTemplate Tasks; retry depois é no-op", async () => {
    const client = await createTestClient();
    const service = await createTestServiceWithTemplates();
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        shareToken: randomUUID(),
        title: `Proposta avulsa de teste (guard kickoff) ${randomUUID()}`,
        items: [
          {
            kind: "service",
            refId: service.id,
            name: service.name,
            price: 500,
            billingType: "ONE_TIME",
          },
        ] as unknown as Prisma.InputJsonValue,
        total: 500,
        status: "ACCEPTED",
      },
    });
    createdProposalIds.push(proposal.id);

    // Kickoff-only: MEETING, clientId, proposalId — SEM nenhuma Task
    // operacional ainda.
    await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: `Agendar Kickoff — ${client.companyName}`,
        type: "MEETING",
        priority: "MEDIUM",
        status: "BACKLOG",
        clientId: client.id,
        proposalId: proposal.id,
      },
    });

    await activateServicesForPaidProposal(proposal.id, SPACE, new Date());

    const contractedServices = await prisma.contractedService.findMany({
      where: { clientId: client.id, deletedAt: null },
    });
    expect(contractedServices).toHaveLength(1);

    const operationalTasks = await prisma.task.findMany({
      where: {
        proposalId: proposal.id,
        type: { not: "MEETING" },
        deletedAt: null,
      },
    });
    expect(operationalTasks).toHaveLength(2);
    // PR12: Tasks de ActivityTemplate (ativação real) sempre CLIENT_OPERATIONAL.
    for (const t of operationalTasks) {
      expect(t.workContext).toBe("CLIENT_OPERATIONAL");
    }

    const kickoffTasks = await prisma.task.findMany({
      where: { proposalId: proposal.id, type: "MEETING", deletedAt: null },
    });
    expect(kickoffTasks).toHaveLength(1);

    // Item 1-C: retry depois que a ativação operacional JÁ existe — no-op.
    await activateServicesForPaidProposal(proposal.id, SPACE, new Date());
    const contractedServicesAfterRetry =
      await prisma.contractedService.findMany({
        where: { clientId: client.id, deletedAt: null },
      });
    expect(contractedServicesAfterRetry).toHaveLength(1);
    const operationalTasksAfterRetry = await prisma.task.findMany({
      where: {
        proposalId: proposal.id,
        type: { not: "MEETING" },
        deletedAt: null,
      },
    });
    expect(operationalTasksAfterRetry).toHaveLength(2);
  });
});

describe("promoteClientOnContractSignature — tenantId explícito no evento (correção pós-#294, item 8)", () => {
  it("Contract de outro tenant (aceite público sem sessão): logCommercialEvent grava o tenantId do PRÓPRIO Contract, nunca o tenant default da sessão", async () => {
    const otherTenantClient = await prisma.client.create({
      data: {
        tenantId: "tenant-B",
        space: SPACE,
        companyName: `Cliente tenant-B ${randomUUID()}`,
        status: "LEAD",
      },
    });
    createdClientIds.push(otherTenantClient.id);

    // Contract sintético — só os campos que `promoteClientOnContractSignature`
    // realmente lê (`tenantId`, `clientId`, `proposalId`, `space`, `id`).
    // auth() está mockado sem sessão neste arquivo: se o evento dependesse
    // de `getCurrentTenantId()` (fallback "leadforge"), o teste pegaria o
    // tenant ERRADO.
    const fakeContract = {
      id: `contract-${randomUUID()}`,
      tenantId: "tenant-B",
      space: SPACE,
      clientId: otherTenantClient.id,
      proposalId: null,
    } as unknown as ContractDTO;

    await promoteClientOnContractSignature(fakeContract, SPACE);

    const clientAfter = await prisma.client.findUniqueOrThrow({
      where: { id: otherTenantClient.id },
    });
    expect(clientAfter.status).toBe("ACTIVE");

    const event = await prisma.commercialFlowEvent.findFirst({
      where: {
        contractId: fakeContract.id,
        type: "contract.client_activated",
      },
    });
    expect(event?.tenantId).toBe("tenant-B");

    await prisma.commercialFlowEvent.deleteMany({
      where: { contractId: fakeContract.id },
    });
  });
});
