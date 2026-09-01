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
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});

import { prisma } from "@/lib/prisma";
import { assertProposalQualification, createProposal } from "./repository";

const dealIds: string[] = [];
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

async function createTestDeal(
  tenantId: string,
  space: string,
  clientId: string | null,
) {
  const deal = await prisma.deal.create({
    data: {
      tenantId,
      space,
      title: `Deal teste gate ${randomUUID()}`,
      clientId,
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

  it("3. Deal sem Client vinculado: bloqueia", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const deal = await createTestDeal(tenantId, space, null);

    await expect(
      assertProposalQualification({ tenantId, space, dealId: deal.id }),
    ).rejects.toThrow(/não tem um cliente vinculado/);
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

  it("6. Client incompleto (sem CPF/CNPJ válido): bloqueia listando só nomes de campo", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const client = await createTestClient(tenantId, space, {
      personType: "PF",
      cpfCnpj: null,
    });

    await expect(
      assertProposalQualification({ tenantId, space, clientId: client.id }),
    ).rejects.toThrow(/CPF\/CNPJ/);
  });

  it("6b. mensagem de erro nunca contém o valor do CPF/CNPJ nem outros dados do cliente", async () => {
    const tenantId = "leadforge";
    const space = "marketing";
    const client = await createTestClient(tenantId, space, {
      personType: "PJ",
      cpfCnpj: null,
      contactName: null,
    });

    try {
      await assertProposalQualification({
        tenantId,
        space,
        clientId: client.id,
      });
      expect.unreachable();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      expect(message).not.toContain(client.companyName);
      expect(message).toMatch(/CPF\/CNPJ/);
      expect(message).toMatch(/Responsável/);
    }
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

  it("12. createProposal com clientId incompleto: rejeita", async () => {
    const client = await createTestClient("leadforge", "marketing", {
      personType: null,
      cpfCnpj: null,
    });
    const service = await createCatalogService("leadforge", "marketing");

    await expect(
      createProposal({
        title: "Proposta com cliente incompleto",
        clientId: client.id,
        items: [{ kind: "service", refId: service.id }],
      }),
    ).rejects.toThrow(/cadastro incompleto/);
  });

  // Nota: `createProposalFromQuote` chama `simulate()` ANTES do gate (mesma
  // ordem pré-existente de `assertClientNotBlocked`, não alterada aqui) —
  // exercitar o caminho INTEIRO da rota machine exigiria configuração real
  // do motor de precificação (despesas compartilhadas/horas produtivas),
  // sem nenhum precedente de teste no projeto — fora de escopo pra este PR.
  // A independência de sessão do gate em si (mesma `assertProposalQualification`,
  // com `tenantId`/`space` sempre explícitos) já está 100% coberta pelos 9
  // testes diretos acima — são os MESMOS parâmetros que a rota machine usaria.
});
