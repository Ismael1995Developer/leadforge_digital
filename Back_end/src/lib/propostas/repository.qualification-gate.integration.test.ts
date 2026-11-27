/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre `assertProposalQualification` (PR 5, §3) — o gate central que
 * impede Proposal sem Client qualificado, nos 3 casos (Deal+Client,
 * Client direto, nem um nem outro) — e sua integração real dentro de
 * `createProposal`/`createProposalFromQuote` (painel e rota de máquina).
 *
 * `assertProposalQualification` recebe tenantId/space explícitos (nunca
 * via sessão) — por isso os testes de isolamento cross-tenant/cross-space
 * chamam a função direto, sem precisar mockar `getCurrentTenantId`/
 * `getActiveSpaceId` (que só importam pros testes de integração REAL com
 * `createProposal`, abaixo).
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

// `createProposalFromQuote` chama `simulate()` ANTES do gate — mockado aqui
// (revisão final #253, item 1) só pra exercitar o resto da função de ponta a
// ponta (gate + resolução de clientId canônico + persistência) sem depender
// de configuração real do motor de precificação (despesas compartilhadas/
// horas produtivas — sem nenhum precedente de teste no projeto, e mexer nas
// PricingSettings reais de "leadforge"/"marketing" arriscaria contaminar
// outros testes de integração rodando contra o mesmo Postgres). O que este
// arquivo testa é o GATE, não o motor de precificação — este já tem
// cobertura própria em `precifica/*.test.ts`.
//
// Achado à parte (fora do escopo desta revisão — itens 1/2/3 não pedem
// mexer em `precifica/simulacao.ts`): `createProposalFromQuote` chama
// `simulate(input.sim)` sem repassar o `spaceOverride` recebido — a rota de
// máquina (N8N) roda sem sessão, então esse `simulate()` interno cai no
// espaço da SESSÃO ausente em vez do espaço explícito da chamada. Registrado
// no relatório final, não corrigido aqui.
vi.mock("@backend/lib/precifica/simulacao", () => ({
  simulate: vi.fn().mockResolvedValue({
    hours: 10,
    hourlyCost: 10,
    laborCost: 100,
    adjustedCost: 100,
    directCosts: 0,
    thirdPartyCosts: 0,
    preliminaryCost: 100,
    reserve: 10,
    totalCost: 110,
    margins: { minima: 0.2, padrao: 0.35, premium: 0.35 },
    taxRate: 0.06,
    commission: 0,
    slaPct: 0,
    prices: { minimo: 150, recomendado: 180, premium: 180 },
    selectedTier: "recomendado",
    selectedPrice: 180,
    discount: 0,
    finalPrice: 180,
    effectiveMargin: 0.35,
    requiresApproval: false,
    clientName: null,
    serviceName: "Serviço de teste (gate qualificação)",
    traffic: null,
    deadline: {
      requestedDays: null,
      minimumDeliveryDays: null,
      tooShort: false,
      slaRequiresApproval: false,
    },
    context: {
      areaName: null,
      complexityName: null,
      slaName: null,
      baseCostPerHour: 10,
    },
  }),
}));

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  assertProposalQualification,
  createProposal,
  createProposalFromQuote,
} from "./repository";

const dealIds: string[] = [];
const contactIds: string[] = [];
const clientIds: string[] = [];
const proposalIds: string[] = [];
const serviceIds: string[] = [];

async function createTestClient(
  tenantId: string,
  space: string,
  overrides: Partial<{
    personType: "PF" | "PJ" | null;
    cpfCnpj: string | null;
    email: string | null;
    whatsapp: string | null;
    contactName: string | null;
  }> = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId,
      space,
      companyName: `Cliente teste ${randomUUID()}`,
      personType: overrides.personType ?? "PF",
      cpfCnpj:
        overrides.personType === undefined
          ? "111.444.777-35"
          : (overrides.cpfCnpj ?? null),
      email: overrides.email ?? `cliente-${randomUUID()}@example.com`,
      whatsapp: overrides.whatsapp ?? "51999999999",
      contactName: overrides.contactName ?? null,
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createTestContact(
  tenantId: string,
  space: string,
  name: string,
  email = `contato-${randomUUID()}@example.com`,
) {
  const contact = await prisma.crmContact.create({
    data: { tenantId, space, name, email },
  });
  contactIds.push(contact.id);
  return contact;
}

async function createTestDeal(
  tenantId: string,
  space: string,
  clientId: string | null,
  contactId?: string,
) {
  const deal = await prisma.deal.create({
    data: {
      tenantId,
      space,
      title: `Deal teste gate ${randomUUID()}`,
      clientId,
      contactId: contactId ?? null,
    },
  });
  dealIds.push(deal.id);
  return deal;
}

async function createCatalogService(tenantId: string, space: string) {
  const service = await prisma.service.create({
    data: {
      tenantId,
      space,
      name: `Serviço gate ${randomUUID()}`,
      type: "ONE_OFF",
      idealPrice: 500,
    },
  });
  serviceIds.push(service.id);
  return service;
}

afterEach(async () => {
  await prisma.proposal.deleteMany({
    where: { id: { in: proposalIds.splice(0) } },
  });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds.splice(0) } } });
  await prisma.crmContact.deleteMany({
    where: { id: { in: contactIds.splice(0) } },
  });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
  await prisma.service.deleteMany({
    where: { id: { in: serviceIds.splice(0) } },
  });
});

describe("assertProposalQualification — chamada direta (regras A/B/C)", () => {
  it("1. Deal + Client qualificado: aceita (não lança)", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const client = await createTestClient(tenantId, space);
    const deal = await createTestDeal(tenantId, space, client.id);

    await expect(
      assertProposalQualification({ tenantId, space, dealId: deal.id }),
    ).resolves.toEqual({ clientId: client.id });
  });

  it("1b. dealId presente SEM clientId explícito: devolve o clientId do Deal, nunca null (revisão de PR — evita Proposal client-less mesmo com Deal qualificado)", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const client = await createTestClient(tenantId, space);
    const deal = await createTestDeal(tenantId, space, client.id);

    const result = await assertProposalQualification({
      tenantId,
      space,
      dealId: deal.id,
      // clientId de propósito omitido — só dealId.
    });
    expect(result.clientId).toBe(client.id);
    expect(result.clientId).not.toBeNull();
  });

  it("2. Client direto (sem dealId) qualificado: aceita, devolve o mesmo clientId", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const client = await createTestClient(tenantId, space);

    await expect(
      assertProposalQualification({ tenantId, space, clientId: client.id }),
    ).resolves.toEqual({ clientId: client.id });
  });

  it("3. Deal sem cliente e sem contato com nome: bloqueia", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const deal = await createTestDeal(tenantId, space, null);

    await expect(
      assertProposalQualification({ tenantId, space, dealId: deal.id }),
    ).rejects.toThrow(/contato com nome/);
  });

  it("3b. Deal com contato nomeado e sem cliente: a proposta nasce sem clientId", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const contact = await createTestContact(tenantId, space, "Maria Lead");
    const deal = await createTestDeal(tenantId, space, null, contact.id);

    await expect(
      assertProposalQualification({ tenantId, space, dealId: deal.id }),
    ).resolves.toEqual({ clientId: null });

    const service = await createCatalogService(tenantId, space);
    const proposal = await createProposal({
      title: "Proposta de lead",
      dealId: deal.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(proposal.id);
    expect(proposal.clientId).toBeNull();
  });

  it("3c. contato sem nome não entra na mensagem de erro", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const email = "segredo-contato@example.com";
    const contact = await createTestContact(tenantId, space, "   ", email);
    const deal = await createTestDeal(tenantId, space, null, contact.id);

    await expect(
      assertProposalQualification({ tenantId, space, dealId: deal.id }),
    ).rejects.toThrow(/contato com nome/);
    try {
      await assertProposalQualification({ tenantId, space, dealId: deal.id });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toContain(email);
    }
  });

  it("4. Nem dealId nem clientId: bloqueia", async () => {
    const tenantId = "leadforge";
    const space = "marketing";

    await expect(
      assertProposalQualification({ tenantId, space }),
    ).rejects.toThrow(/sem cliente vinculado/);
  });

  it("5. clientId divergente do Deal.clientId: bloqueia por conflito", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const clientA = await createTestClient(tenantId, space);
    const clientB = await createTestClient(tenantId, space);
    const deal = await createTestDeal(tenantId, space, clientA.id);

    await expect(
      assertProposalQualification({
        tenantId,
        space,
        dealId: deal.id,
        clientId: clientB.id,
      }),
    ).rejects.toThrow(/não corresponde ao cliente vinculado/);
  });

  it("5b. clientId igual ao Deal.clientId: não é conflito, aceita", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const client = await createTestClient(tenantId, space);
    const deal = await createTestDeal(tenantId, space, client.id);

    await expect(
      assertProposalQualification({
        tenantId,
        space,
        dealId: deal.id,
        clientId: client.id,
      }),
    ).resolves.toEqual({ clientId: client.id });
  });

  it("6. Client incompleto (sem CPF/CNPJ): a proposta segue com esse cliente", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const client = await createTestClient(tenantId, space, {
      personType: "PF",
      cpfCnpj: null,
    });

    await expect(
      assertProposalQualification({ tenantId, space, clientId: client.id }),
    ).resolves.toEqual({ clientId: client.id });
  });

  it("7. cross-tenant: Client de outro tenant não é encontrado (bloqueia)", async () => {
    const tenantA = `test-tenant-${randomUUID().slice(0, 8)}`;
    const tenantB = `test-tenant-${randomUUID().slice(0, 8)}`;
    const space = "marketing";
    const client = await createTestClient(tenantA, space);

    await expect(
      assertProposalQualification({
        tenantId: tenantB,
        space,
        clientId: client.id,
      }),
    ).rejects.toThrow(/Cliente não encontrado/);
  });

  it("8. cross-space (mesmo tenant): Client de outro space não é encontrado (bloqueia)", async () => {
    const tenantId = `test-tenant-${randomUUID().slice(0, 8)}`;
    const client = await createTestClient(tenantId, "solar");

    await expect(
      assertProposalQualification({
        tenantId,
        space: "marketing",
        clientId: client.id,
      }),
    ).rejects.toThrow(/Cliente não encontrado/);
  });

  it("9. cross-tenant via dealId: Deal de outro tenant não é encontrado (bloqueia)", async () => {
    const tenantA = `test-tenant-${randomUUID().slice(0, 8)}`;
    const tenantB = `test-tenant-${randomUUID().slice(0, 8)}`;
    const space = "marketing";
    const client = await createTestClient(tenantA, space);
    const deal = await createTestDeal(tenantA, space, client.id);

    await expect(
      assertProposalQualification({
        tenantId: tenantB,
        space,
        dealId: deal.id,
      }),
    ).rejects.toThrow(/Negócio não encontrado/);
  });
});

describe("gate integrado em createProposal/createProposalFromQuote", () => {
  it("10. createProposal com clientId qualificado: cria normalmente", async () => {
    const client = await createTestClient("leadforge", "marketing");
    const service = await createCatalogService("leadforge", "marketing");

    const proposal = await createProposal({
      title: "Proposta com cliente qualificado",
      clientId: client.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(proposal.id);
    expect(proposal.clientId).toBe(client.id);
  });

  it("11. createProposal sem clientId nem dealId: rejeita", async () => {
    const service = await createCatalogService("leadforge", "marketing");

    await expect(
      createProposal({
        title: "Proposta sem cliente",
        items: [{ kind: "service", refId: service.id }],
      }),
    ).rejects.toThrow(/sem cliente vinculado/);
  });

  it("12. createProposal com clientId incompleto: grava a proposta", async () => {
    const client = await createTestClient("leadforge", "marketing", {
      personType: null,
      cpfCnpj: null,
    });
    const service = await createCatalogService("leadforge", "marketing");

    const proposal = await createProposal({
      title: "Proposta com cliente incompleto",
      clientId: client.id,
      items: [{ kind: "service", refId: service.id }],
    });
    proposalIds.push(proposal.id);
    expect(proposal.clientId).toBe(client.id);
  });

  it("13. createProposalFromQuote com dealId (Client qualificado) e sim.clientId AUSENTE: Proposal.clientId === Deal.clientId, fim a fim (revisão final #253, item 1 — BLOCKER)", async () => {
    const space: SpaceId = "solar"; // real, distinta de "marketing" — nunca sintética (SpaceId é união fechada)
    const client = await createTestClient("leadforge", space);
    const deal = await createTestDeal("leadforge", space, client.id);

    const proposal = await createProposalFromQuote(
      {
        title: "Proposta via quote — sem sim.clientId",
        dealId: deal.id,
        sim: { hours: 10 },
      },
      undefined,
      space,
    );
    proposalIds.push(proposal.id);

    expect(proposal.clientId).toBe(client.id);
    expect(proposal.clientId).not.toBeNull();
    expect(proposal.dealId).toBe(deal.id);
  });

  it("14. createProposalFromQuote com dealId cujo Client está bloqueado financeiramente e sim.clientId AUSENTE: assertClientNotBlocked bloqueia usando o clientId canônico do Deal (revisão final #253, item 1 — BLOCKER)", async () => {
    const space: SpaceId = "solar"; // real, distinta de "marketing" — nunca sintética (SpaceId é união fechada)
    const client = await prisma.client.create({
      data: {
        tenantId: "leadforge",
        space,
        companyName: `Cliente bloqueado ${randomUUID()}`,
        personType: "PF",
        cpfCnpj: "111.444.777-35",
        email: `bloqueado-${randomUUID()}@example.com`,
        whatsapp: "51999999999",
        billingBlocked: true,
      },
    });
    clientIds.push(client.id);
    const deal = await createTestDeal("leadforge", space, client.id);

    await expect(
      createProposalFromQuote(
        {
          title: "Proposta via quote — client bloqueado",
          dealId: deal.id,
          sim: { hours: 10 },
        },
        undefined,
        space,
      ),
    ).rejects.toThrow(/bloqueado por inadimplência/);

    const proposalsCreated = await prisma.proposal.count({
      where: { dealId: deal.id },
    });
    expect(proposalsCreated).toBe(0); // nenhuma Proposal nasce quando o bloqueio financeiro dispara
  });
});
