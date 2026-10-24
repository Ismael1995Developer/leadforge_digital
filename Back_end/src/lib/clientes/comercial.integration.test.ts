/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Cobre a Ficha Comercial do Client (PR13): Client como âncora (segurança
 * IDOR/cross-tenant/cross-space/soft-delete/gate `showCrm`), Negócio atual
 * (prioridade aberto>WON>LOST, nunca soma), Proposta canônica (nunca soma,
 * nunca elege avulsa sem Deal atual), Contrato atual (SIGNED>SENT>DRAFT),
 * Financeiro (Invoice como autoridade, "vencido" sempre derivado),
 * Tasks/Meetings escopadas por Client (nunca por soft-FK compartilhada) e
 * ausência de PII técnica no DTO.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- comercial.integration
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
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  getClientOverview,
  listClientDeals,
  listClientProposals,
  listClientContracts,
  listClientInvoices,
  listClientTasks,
  listClientMeetings,
} from "./comercial";

const activeSpaceSpy = vi
  .spyOn(spacesServer, "getActiveSpace")
  .mockResolvedValue(getSpace("marketing"));
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue("marketing");

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
// Space cujo `showCrm` é false — o que prova o gate de `resolveClientAnchor`.
// Era `solar` até os Spaces operacionais passarem a dispor de todos os
// módulos (solar ganhou showCrm); `particular` é o Space Pessoal, a exceção
// deliberada da regra, e segue sendo o único sem CRM.
const NO_CRM_SPACE: SpaceId = "particular";

function useSpace(id: SpaceId) {
  activeSpaceSpy.mockResolvedValue(getSpace(id));
}

function useTenant(id: string) {
  vi.mocked(getCurrentTenantId).mockResolvedValue(id);
}

const createdClientIds: string[] = [];
const createdDealIds: string[] = [];
const createdProposalIds: string[] = [];
const createdContractIds: string[] = [];
const createdInvoiceIds: string[] = [];
const createdTaskIds: string[] = [];
const createdMeetingIds: string[] = [];
const createdPipelineIds: string[] = [];

async function createTestClient(
  overrides: {
    space?: SpaceId;
    tenantId?: string;
    deletedAt?: Date | null;
  } = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: overrides.tenantId ?? TENANT_ID,
      space: overrides.space ?? SPACE,
      companyName: `Cliente comercial ${randomUUID()}`,
      deletedAt: overrides.deletedAt ?? null,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestDeal(
  clientId: string | null,
  overrides: Partial<{
    stage:
      | "NEW_LEAD"
      | "CONTACTED"
      | "DIAGNOSIS"
      | "PROPOSAL_SENT"
      | "NEGOTIATION"
      | "WON"
      | "LOST";
    updatedAt: Date;
    wonAt: Date | null;
    lostAt: Date | null;
    pipelineId: string | null;
    stageId: string | null;
    space: SpaceId;
    tenantId: string;
  }> = {},
) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: overrides.tenantId ?? TENANT_ID,
      space: overrides.space ?? SPACE,
      title: `Negócio comercial ${randomUUID()}`,
      clientId,
      stage: overrides.stage ?? "NEW_LEAD",
      wonAt: overrides.wonAt ?? null,
      lostAt: overrides.lostAt ?? null,
      pipelineId: overrides.pipelineId ?? null,
      stageId: overrides.stageId ?? null,
    },
  });
  createdDealIds.push(deal.id);
  if (overrides.updatedAt) {
    await prisma.deal.update({
      where: { id: deal.id },
      data: { updatedAt: overrides.updatedAt },
    });
  }
  return deal;
}

async function createTestPipelineStage() {
  const pipeline = await prisma.pipeline.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      name: `Pipeline ${randomUUID()}`,
    },
  });
  createdPipelineIds.push(pipeline.id);
  const stage = await prisma.pipelineStage.create({
    data: {
      pipelineId: pipeline.id,
      name: "Diagnóstico em curso",
      slug: `diagnostico-${randomUUID()}`,
      color: "#00ff00",
      category: "DIAGNOSIS",
    },
  });
  return { pipeline, stage };
}

async function createTestProposal(
  clientId: string | null,
  dealId: string | null,
  overrides: Partial<{
    status:
      | "DRAFT"
      | "SENT"
      | "VIEWED"
      | "ACCEPTED"
      | "REJECTED"
      | "EXPIRED"
      | "COMPLETED"
      | "CANCELLED";
    isCurrent: boolean;
    total: number;
    acceptedIp: string;
    acceptedUserAgent: string;
  }> = {},
) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      dealId,
      title: `Proposta comercial ${randomUUID()}`,
      status: overrides.status ?? "SENT",
      isCurrent: overrides.isCurrent ?? false,
      total: overrides.total ?? 1000,
      acceptedIp: overrides.acceptedIp,
      acceptedUserAgent: overrides.acceptedUserAgent,
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

async function createTestContract(
  clientId: string,
  overrides: Partial<{
    status:
      | "DRAFT"
      | "SENT"
      | "SIGNED"
      | "CANCELLED"
      | "CANCELLED_BY_EXPIRATION";
    signedAt: Date | null;
    signedIp: string;
    signedUserAgent: string;
    signedByName: string;
    signedByDocument: string;
    totalValue: number;
    createdAt: Date;
  }> = {},
) {
  const contract = await prisma.contract.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      title: `Contrato comercial ${randomUUID()}`,
      duration: "MONTHLY",
      startDate: new Date(),
      endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      status: overrides.status ?? "DRAFT",
      totalValue: overrides.totalValue ?? 500,
      content: "Conteúdo do contrato de teste.",
      signedAt: overrides.signedAt,
      signedIp: overrides.signedIp,
      signedUserAgent: overrides.signedUserAgent,
      signedByName: overrides.signedByName,
      signedByDocument: overrides.signedByDocument,
    },
  });
  createdContractIds.push(contract.id);
  if (overrides.createdAt) {
    await prisma.contract.update({
      where: { id: contract.id },
      data: { createdAt: overrides.createdAt },
    });
  }
  return contract;
}

async function createTestInvoice(
  clientId: string,
  overrides: Partial<{
    status: "PENDING" | "PAID" | "CANCELLED";
    type: "RECEIVABLE" | "PAYABLE";
    amount: number;
    dueDate: Date;
  }> = {},
) {
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      type: overrides.type ?? "RECEIVABLE",
      description: `Fatura de teste ${randomUUID()}`,
      amount: overrides.amount ?? 100,
      dueDate: overrides.dueDate ?? new Date(),
      status: overrides.status ?? "PENDING",
    },
  });
  createdInvoiceIds.push(invoice.id);
  return invoice;
}

async function createTestTask(
  clientId: string | null,
  overrides: Partial<{
    status: "BACKLOG" | "TODO" | "IN_PROGRESS" | "DONE" | "CANCELLED";
    workContext: "INTERNAL" | "COMMERCIAL" | "CLIENT_OPERATIONAL" | null;
    dueDate: Date | null;
    createdAt: Date;
  }> = {},
) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa comercial ${randomUUID()}`,
      clientId,
      status: overrides.status ?? "TODO",
      workContext: overrides.workContext,
      dueDate: overrides.dueDate,
    },
  });
  createdTaskIds.push(task.id);
  if (overrides.createdAt) {
    await prisma.task.update({
      where: { id: task.id },
      data: { createdAt: overrides.createdAt },
    });
  }
  return task;
}

async function createTestMeeting(
  clientId: string | null,
  overrides: Partial<{
    status: "IN_PROGRESS" | "ENDED" | "CANCELLED";
    startedAt: Date;
    endedAt: Date | null;
    dealId: string | null;
  }> = {},
) {
  const meeting = await prisma.meeting.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Reunião comercial ${randomUUID()}`,
      clientId,
      status: overrides.status ?? "ENDED",
      startedAt: overrides.startedAt ?? new Date(),
      endedAt: overrides.endedAt ?? new Date(),
      dealId: overrides.dealId ?? null,
    },
  });
  createdMeetingIds.push(meeting.id);
  return meeting;
}

afterEach(async () => {
  useSpace(SPACE);
  useTenant(TENANT_ID);
  const meetingIds = createdMeetingIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  const invoiceIds = createdInvoiceIds.splice(0);
  const contractIds = createdContractIds.splice(0);
  const proposalIds = createdProposalIds.splice(0);
  const dealIds = createdDealIds.splice(0);
  const pipelineIds = createdPipelineIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  if (meetingIds.length)
    await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
  if (taskIds.length)
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  if (invoiceIds.length)
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  if (contractIds.length)
    await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
  if (proposalIds.length)
    await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  if (dealIds.length)
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  if (pipelineIds.length)
    await prisma.pipeline.deleteMany({ where: { id: { in: pipelineIds } } });
  for (const id of clientIds) {
    await prisma.client.delete({ where: { id } }).catch(() => {});
  }
});

describe("getClientOverview — Client como âncora (auditoria §4/§6/§29)", () => {
  it("1. Client local → overview correto", async () => {
    const client = await createTestClient();
    const overview = await getClientOverview(client.id);
    expect(overview.client.id).toBe(client.id);
    expect(overview.deal.current).toBeNull();
    expect(overview.proposal.current).toBeNull();
    expect(overview.contract.current).toBeNull();
    expect(overview.financeiro.emAberto).toBe(0);
    expect(overview.operacional.tasksAbertas).toBe(0);
  });

  it("2. Client inexistente → 404 (NotFoundError)", async () => {
    await expect(getClientOverview(randomUUID())).rejects.toThrow(
      "Cliente não encontrado",
    );
  });

  it("3. Client soft-deleted → 404, mesmo erro de 'não encontrado'", async () => {
    const client = await createTestClient({ deletedAt: new Date() });
    await expect(getClientOverview(client.id)).rejects.toThrow(
      "Cliente não encontrado",
    );
  });

  it("4. Client cross-tenant → 404, mesmo erro (nunca distingue de inexistente)", async () => {
    const client = await createTestClient({ tenantId: "outro-tenant" });
    await expect(getClientOverview(client.id)).rejects.toThrow(
      "Cliente não encontrado",
    );
  });

  it("5. Client cross-space → 404, mesmo erro", async () => {
    const client = await createTestClient({ space: "myfamily" });
    await expect(getClientOverview(client.id)).rejects.toThrow(
      "Cliente não encontrado",
    );
  });

  it("22. Space sem showCrm (particular) → mesmo 404 genérico, nunca expõe a ficha comercial nem distingue o motivo (correção pós-#296, item 12)", async () => {
    const client = await createTestClient({ space: NO_CRM_SPACE });
    useSpace(NO_CRM_SPACE);
    await expect(getClientOverview(client.id)).rejects.toThrow(
      "Cliente não encontrado",
    );
  });
});

describe("getClientOverview — Negócio atual (auditoria §7/§10, item 31)", () => {
  it("Deal aberto vence WON quando ambos existem", async () => {
    const client = await createTestClient();
    await createTestDeal(client.id, { stage: "WON", wonAt: new Date() });
    const open = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    const overview = await getClientOverview(client.id);
    expect(overview.deal.kind).toBe("OPEN");
    expect(overview.deal.current?.id).toBe(open.id);
  });

  it("WON vence LOST quando não há Deal aberto", async () => {
    const client = await createTestClient();
    await createTestDeal(client.id, { stage: "LOST", lostAt: new Date() });
    const won = await createTestDeal(client.id, {
      stage: "WON",
      wonAt: new Date(),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.deal.kind).toBe("WON");
    expect(overview.deal.current?.id).toBe(won.id);
  });

  it("LOST só aparece como histórico quando não há aberto nem WON", async () => {
    const client = await createTestClient();
    const lost = await createTestDeal(client.id, {
      stage: "LOST",
      lostAt: new Date(),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.deal.kind).toBe("LOST");
    expect(overview.deal.current?.id).toBe(lost.id);
  });

  it("Deal de outro Client nunca entra como negócio atual", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    await createTestDeal(otherClient.id, { stage: "NEGOTIATION" });
    const overview = await getClientOverview(client.id);
    expect(overview.deal.current).toBeNull();
    expect(overview.deal.kind).toBeNull();
  });

  it("nome real de Pipeline/PipelineStage aparece (nunca inventado pela enum)", async () => {
    const client = await createTestClient();
    const { pipeline, stage } = await createTestPipelineStage();
    await createTestDeal(client.id, {
      stage: "DIAGNOSIS",
      pipelineId: pipeline.id,
      stageId: stage.id,
    });
    const overview = await getClientOverview(client.id);
    expect(overview.deal.current?.pipelineName).toBe(pipeline.name);
    expect(overview.deal.current?.stageName).toBe(stage.name);
    expect(overview.deal.current?.stageColor).toBe(stage.color);
  });

  it("nenhum somatório de Deals — commercialValue vem só da Proposal canônica do Deal escolhido", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    await createTestProposal(client.id, deal.id, {
      status: "SENT",
      total: 500,
    });
    await createTestProposal(client.id, deal.id, {
      status: "ACCEPTED",
      total: 900,
    });
    const overview = await getClientOverview(client.id);
    expect(overview.deal.current?.commercialValue).toBe(900);
  });

  it("5. WON legado (wonAt=null) nunca vence um WON mais novo com wonAt real, mesmo que o legado tenha updatedAt mais recente (sem backfill da migration)", async () => {
    const client = await createTestClient();
    const legacyWon = await createTestDeal(client.id, {
      stage: "WON",
      // updatedAt ADVERSARIAL: mais recente que o Deal com wonAt real — sem
      // o fix (`nulls: "last"`), o NULL venceria por ORDER BY ... DESC do
      // Postgres colocar NULL primeiro.
      updatedAt: new Date(),
    });
    const datedWon = await createTestDeal(client.id, {
      stage: "WON",
      wonAt: new Date(Date.now() - 60_000),
      updatedAt: new Date(Date.now() - 60_000),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.deal.kind).toBe("WON");
    expect(overview.deal.current?.id).toBe(datedWon.id);
    void legacyWon;
  });

  it("5b. mesma robustez pra LOST legado (lostAt=null)", async () => {
    const client = await createTestClient();
    const legacyLost = await createTestDeal(client.id, {
      stage: "LOST",
      updatedAt: new Date(),
    });
    const datedLost = await createTestDeal(client.id, {
      stage: "LOST",
      lostAt: new Date(Date.now() - 60_000),
      updatedAt: new Date(Date.now() - 60_000),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.deal.kind).toBe("LOST");
    expect(overview.deal.current?.id).toBe(datedLost.id);
    void legacyLost;
  });
});

describe("getClientOverview — Proposta atual (auditoria §8/§12, item 32)", () => {
  it("canonical ACCEPTED vence entre várias do mesmo Deal", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    await createTestProposal(client.id, deal.id, { status: "SENT" });
    const accepted = await createTestProposal(client.id, deal.id, {
      status: "ACCEPTED",
    });
    const overview = await getClientOverview(client.id);
    expect(overview.proposal.current?.id).toBe(accepted.id);
    expect(overview.proposal.ambiguous).toBe(false);
  });

  it("ambiguidade (2 ACCEPTED sem isCurrent único) → proposal null + ambiguous true, nunca escolhe arbitrariamente", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    await createTestProposal(client.id, deal.id, { status: "ACCEPTED" });
    await createTestProposal(client.id, deal.id, { status: "ACCEPTED" });
    const overview = await getClientOverview(client.id);
    expect(overview.proposal.current).toBeNull();
    expect(overview.proposal.ambiguous).toBe(true);
  });

  it("alternativas não são somadas — total do card é só o da canônica", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    await createTestProposal(client.id, deal.id, {
      status: "SENT",
      total: 300,
    });
    const current = await createTestProposal(client.id, deal.id, {
      status: "VIEWED",
      isCurrent: true,
      total: 700,
    });
    const overview = await getClientOverview(client.id);
    expect(overview.proposal.current?.id).toBe(current.id);
    expect(overview.proposal.current?.total).toBe(700);
  });

  it("Proposal de outro Client não entra na canônica deste Client", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    const otherDeal = await createTestDeal(otherClient.id, {
      stage: "NEGOTIATION",
    });
    await createTestProposal(otherClient.id, otherDeal.id, {
      status: "ACCEPTED",
    });
    await createTestDeal(client.id); // garante que o cenário tem Deal, mas sem Proposal
    const overview = await getClientOverview(client.id);
    // A Proposal do outro Client nunca deveria influenciar este resultado —
    // usamos o Deal do próprio client (sem proposta) como cenário de controle.
    void deal;
    expect(overview.proposal.current).toBeNull();
  });

  it("7. Deal×Client poisoning: Proposal.dealId aponta pro Deal do Client A mas Proposal.clientId=B → NÃO aparece na ficha de A (defesa em profundidade)", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    // Dado inconsistente: dealId é do Deal do Client A, mas clientId da
    // Proposal aponta pro Client B — nunca deveria acontecer via
    // createTask/createProposal normais, mas o filtro defensivo não pode
    // depender disso.
    await createTestProposal(otherClient.id, deal.id, { status: "ACCEPTED" });
    const overview = await getClientOverview(client.id);
    expect(overview.deal.current?.id).toBe(deal.id);
    expect(overview.proposal.current).toBeNull();
    expect(overview.deal.current?.commercialValue).toBeNull();
  });

  it("Proposal avulsa (dealId=null) NUNCA vira 'atual' quando não há Deal atual", async () => {
    const client = await createTestClient();
    await createTestProposal(client.id, null, { status: "ACCEPTED" });
    const overview = await getClientOverview(client.id);
    expect(overview.deal.current).toBeNull();
    expect(overview.proposal.current).toBeNull();
  });
});

describe("getClientOverview — Contrato atual (auditoria §9/§13)", () => {
  it("10. Contrato local aparece; prioridade SIGNED > SENT > DRAFT, cancelados excluídos do card atual", async () => {
    const client = await createTestClient();
    await createTestContract(client.id, { status: "CANCELLED" });
    await createTestContract(client.id, { status: "DRAFT" });
    await createTestContract(client.id, { status: "SENT" });
    const signed = await createTestContract(client.id, {
      status: "SIGNED",
      signedAt: new Date(),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.contract.current?.id).toBe(signed.id);
    expect(overview.contract.current?.status).toBe("SIGNED");
  });

  it("Contrato de outro Client nunca aparece", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    await createTestContract(otherClient.id, {
      status: "SIGNED",
      signedAt: new Date(),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.contract.current).toBeNull();
  });

  it("6. Contrato SIGNED legado (signedAt=null) nunca vence um SIGNED mais novo com signedAt real, mesmo com createdAt mais recente", async () => {
    const client = await createTestClient();
    const legacySigned = await createTestContract(client.id, {
      status: "SIGNED",
      signedAt: null,
      createdAt: new Date(),
    });
    const datedSigned = await createTestContract(client.id, {
      status: "SIGNED",
      signedAt: new Date(Date.now() - 60_000),
      createdAt: new Date(Date.now() - 60_000),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.contract.current?.id).toBe(datedSigned.id);
    void legacySigned;
  });
});

describe("getClientOverview — Financeiro (auditoria §10/§14, item 33)", () => {
  it("PENDING soma emAberto; vencida soma emAberto E vencido; PAID soma pagoAcumulado; CANCELLED/PAYABLE não somam", async () => {
    const client = await createTestClient();
    const ontem = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const amanha = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await createTestInvoice(client.id, {
      status: "PENDING",
      amount: 100,
      dueDate: amanha,
    });
    await createTestInvoice(client.id, {
      status: "PENDING",
      amount: 50,
      dueDate: ontem,
    });
    await createTestInvoice(client.id, { status: "PAID", amount: 200 });
    await createTestInvoice(client.id, { status: "CANCELLED", amount: 999 });
    await createTestInvoice(client.id, {
      type: "PAYABLE",
      status: "PENDING",
      amount: 999,
    });
    const overview = await getClientOverview(client.id);
    expect(overview.financeiro.emAberto).toBe(150);
    expect(overview.financeiro.vencido).toBe(50);
    expect(overview.financeiro.pagoAcumulado).toBe(200);
  });

  it("4. Próxima cobrança é a próxima a VENCER (dueDate>=hoje), nunca uma PENDING já vencida — mesmo havendo uma vencida mais antiga", async () => {
    const client = await createTestClient();
    const ontem = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const amanha = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await createTestInvoice(client.id, {
      status: "PENDING",
      amount: 50,
      dueDate: ontem,
    });
    const futura = await createTestInvoice(client.id, {
      status: "PENDING",
      amount: 100,
      dueDate: amanha,
    });
    const overview = await getClientOverview(client.id);
    expect(overview.financeiro.proximaCobranca?.id).toBe(futura.id);
    expect(overview.financeiro.proximaCobranca?.dueDate).toBe(
      amanha.toISOString(),
    );
  });

  it("4b. Só existem vencidas → proximaCobranca é null (vencidas continuam contabilizadas em emAberto/vencido)", async () => {
    const client = await createTestClient();
    const ontem = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await createTestInvoice(client.id, {
      status: "PENDING",
      amount: 50,
      dueDate: ontem,
    });
    const overview = await getClientOverview(client.id);
    expect(overview.financeiro.proximaCobranca).toBeNull();
    expect(overview.financeiro.emAberto).toBe(50);
    expect(overview.financeiro.vencido).toBe(50);
  });

  it("Client sem nenhuma Invoice → todos os totais zerados, próxima cobrança null", async () => {
    const client = await createTestClient();
    const overview = await getClientOverview(client.id);
    expect(overview.financeiro).toEqual({
      emAberto: 0,
      vencido: 0,
      pagoAcumulado: 0,
      proximaCobranca: null,
    });
  });
});

describe("listClientInvoices — overdue derivado no servidor (correção pós-#296, item 2)", () => {
  it("Invoice vencendo HOJE (dueDate = meia-noite de hoje) → overdue=false", async () => {
    const client = await createTestClient();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    await createTestInvoice(client.id, { status: "PENDING", dueDate: today });
    const page = await listClientInvoices(client.id);
    expect(page.items[0].overdue).toBe(false);
  });

  it("Invoice vencida ontem → overdue=true", async () => {
    const client = await createTestClient();
    const ontem = new Date();
    ontem.setHours(0, 0, 0, 0);
    ontem.setDate(ontem.getDate() - 1);
    await createTestInvoice(client.id, { status: "PENDING", dueDate: ontem });
    const page = await listClientInvoices(client.id);
    expect(page.items[0].overdue).toBe(true);
  });

  it("Invoice PAID vencida no passado → overdue sempre false (só PENDING pode estar vencida)", async () => {
    const client = await createTestClient();
    const ontem = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await createTestInvoice(client.id, { status: "PAID", dueDate: ontem });
    const page = await listClientInvoices(client.id);
    expect(page.items[0].overdue).toBe(false);
  });
});

describe("getClientOverview — Operacional: Tasks/Meetings (auditoria §11/§12/§15, item 34)", () => {
  it("14/16. Task do Client aparece como próxima e conta como aberta; workContext preservado", async () => {
    const client = await createTestClient();
    await createTestTask(client.id, {
      status: "DONE",
      dueDate: new Date(Date.now() - 1000),
    });
    const proxima = await createTestTask(client.id, {
      status: "TODO",
      workContext: "CLIENT_OPERATIONAL",
      dueDate: new Date(Date.now() + 60_000),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.operacional.tasksAbertas).toBe(1);
    expect(overview.operacional.proximaTask?.id).toBe(proxima.id);
    expect(overview.operacional.proximaTask?.workContext).toBe(
      "CLIENT_OPERATIONAL",
    );
  });

  it("15. Task de outro Client nunca aparece nem conta", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    await createTestTask(otherClient.id, {
      status: "TODO",
      dueDate: new Date(),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.operacional.tasksAbertas).toBe(0);
    expect(overview.operacional.proximaTask).toBeNull();
  });

  it("1. Task CANCELLED com dueDate futura nunca conta como aberta nem vira próxima Task (marketing: doneStatuses só tem DONE, mas inactiveStatuses também tem CANCELLED)", async () => {
    const client = await createTestClient();
    await createTestTask(client.id, {
      status: "CANCELLED",
      dueDate: new Date(Date.now() + 60_000),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.operacional.tasksAbertas).toBe(0);
    expect(overview.operacional.proximaTask).toBeNull();
  });

  it("19. Meeting IN_PROGRESS aparece como reunião em andamento, mesmo havendo uma ENDED mais recente", async () => {
    const client = await createTestClient();
    await createTestMeeting(client.id, {
      status: "ENDED",
      startedAt: new Date(),
      endedAt: new Date(),
    });
    const emAndamento = await createTestMeeting(client.id, {
      status: "IN_PROGRESS",
      startedAt: new Date(Date.now() - 60_000),
      endedAt: null,
    });
    const overview = await getClientOverview(client.id);
    expect(overview.operacional.meeting?.kind).toBe("IN_PROGRESS");
    expect(overview.operacional.meeting?.meeting.id).toBe(emAndamento.id);
  });

  it("sem IN_PROGRESS → mostra a última ENDED; CANCELLED nunca vira 'próxima reunião'", async () => {
    const client = await createTestClient();
    await createTestMeeting(client.id, {
      status: "CANCELLED",
      startedAt: new Date(),
    });
    const antiga = await createTestMeeting(client.id, {
      status: "ENDED",
      startedAt: new Date(Date.now() - 120_000),
      endedAt: new Date(Date.now() - 100_000),
    });
    const recente = await createTestMeeting(client.id, {
      status: "ENDED",
      startedAt: new Date(Date.now() - 60_000),
      endedAt: new Date(Date.now() - 30_000),
    });
    const overview = await getClientOverview(client.id);
    expect(overview.operacional.meeting?.kind).toBe("ENDED");
    expect(overview.operacional.meeting?.meeting.id).toBe(recente.id);
    void antiga;
  });

  it("18. Meeting de outro Client nunca aparece", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    await createTestMeeting(otherClient.id, {
      status: "IN_PROGRESS",
      endedAt: null,
    });
    const overview = await getClientOverview(client.id);
    expect(overview.operacional.meeting).toBeNull();
  });
});

describe("Seções paginadas — auditoria §18-21", () => {
  it("19/20. listClientTasks pagina corretamente (pageSize=20) sem carregar tudo de uma vez", async () => {
    const client = await createTestClient();
    for (let i = 0; i < 25; i++) {
      await createTestTask(client.id, {
        createdAt: new Date(Date.now() - i * 1000),
      });
    }
    const page1 = await listClientTasks(client.id, 1);
    const page2 = await listClientTasks(client.id, 2);
    expect(page1.total).toBe(25);
    expect(page1.items).toHaveLength(20);
    expect(page2.items).toHaveLength(5);
    const ids1 = new Set(page1.items.map((t) => t.id));
    const ids2 = new Set(page2.items.map((t) => t.id));
    expect([...ids1].some((id) => ids2.has(id))).toBe(false);
  });

  it("listClientMeetings resolve o título do Deal em lote (nunca N+1) e nunca mostra Meeting de outro Client", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    await createTestMeeting(client.id, { dealId: deal.id });
    await createTestMeeting(otherClient.id);
    const page = await listClientMeetings(client.id, 1);
    expect(page.total).toBe(1);
    expect(page.items[0].dealTitle).toBe(deal.title);
  });

  it("8. Meeting.dealId inconsistente (Deal pertence a OUTRO Client) → dealTitle null (defesa em profundidade, não confia no soft-FK)", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    const otherDeal = await createTestDeal(otherClient.id, {
      stage: "NEGOTIATION",
    });
    await createTestMeeting(client.id, { dealId: otherDeal.id });
    const page = await listClientMeetings(client.id, 1);
    expect(page.total).toBe(1);
    expect(page.items[0].dealTitle).toBeNull();
  });

  it("8b. Meeting.dealId aponta pra um Deal soft-deletado → dealTitle null", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    await prisma.deal.update({
      where: { id: deal.id },
      data: { deletedAt: new Date() },
    });
    await createTestMeeting(client.id, { dealId: deal.id });
    const page = await listClientMeetings(client.id, 1);
    expect(page.total).toBe(1);
    expect(page.items[0].dealTitle).toBeNull();
  });

  it("listClientDeals/listClientProposals/listClientContracts/listClientInvoices só retornam o Client correto", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    await createTestDeal(otherClient.id, { stage: "NEGOTIATION" });
    await createTestProposal(client.id, deal.id);
    await createTestProposal(otherClient.id, null);
    await createTestContract(client.id);
    await createTestContract(otherClient.id);
    await createTestInvoice(client.id);
    await createTestInvoice(otherClient.id);

    const [deals, proposals, contracts, invoices] = await Promise.all([
      listClientDeals(client.id),
      listClientProposals(client.id),
      listClientContracts(client.id),
      listClientInvoices(client.id),
    ]);
    expect(deals.total).toBe(1);
    expect(proposals.total).toBe(1);
    expect(contracts.total).toBe(1);
    expect(invoices.total).toBe(1);
  });
});

describe("PII — o DTO nunca inclui campos técnicos (auditoria §16, item 30)", () => {
  const FORBIDDEN_KEYS = [
    "signedIp",
    "signedUserAgent",
    "signedByDocument",
    "signedByName",
    "acceptedIp",
    "acceptedUserAgent",
    "shareToken",
    "rawPayload",
  ];

  function assertNoForbiddenKeys(value: unknown) {
    const json = JSON.stringify(value);
    for (const key of FORBIDDEN_KEYS) {
      expect(json.includes(key)).toBe(false);
    }
  }

  it("overview completo (Deal+Proposal+Contract) nunca serializa chaves técnicas/PII", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    await createTestProposal(client.id, deal.id, {
      status: "ACCEPTED",
      acceptedIp: "203.0.113.1",
      acceptedUserAgent: "TestAgent/1.0",
    });
    await createTestContract(client.id, {
      status: "SIGNED",
      signedAt: new Date(),
      signedIp: "203.0.113.2",
      signedUserAgent: "TestAgent/1.0",
      signedByName: "Fulano de Tal",
      signedByDocument: "00000000000",
    });
    const overview = await getClientOverview(client.id);
    assertNoForbiddenKeys(overview);
  });

  it("seções de lista (contracts/proposals) nunca serializam chaves técnicas/PII", async () => {
    const client = await createTestClient();
    await createTestContract(client.id, {
      status: "SIGNED",
      signedAt: new Date(),
      signedIp: "203.0.113.2",
      signedUserAgent: "TestAgent/1.0",
      signedByName: "Fulano de Tal",
      signedByDocument: "00000000000",
    });
    const deal = await createTestDeal(client.id, { stage: "NEGOTIATION" });
    await createTestProposal(client.id, deal.id, {
      status: "ACCEPTED",
      acceptedIp: "203.0.113.1",
      acceptedUserAgent: "TestAgent/1.0",
    });
    const [contracts, proposals] = await Promise.all([
      listClientContracts(client.id),
      listClientProposals(client.id),
    ]);
    assertNoForbiddenKeys(contracts);
    assertNoForbiddenKeys(proposals);
  });
});
