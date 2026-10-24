/**
 * Teste de INTEGRAÇÃO contra o Postgres real — mesma exceção documentada
 * nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre a vinculação automática negócio↔contato por WhatsApp em
 * `createDeal` (`contactWhatsapp`/`contactName`, `validation.ts`): a
 * criação manual continua intocada quando `contactId` já vem escolhido; o
 * campo é ignorado sem quebra quando o telefone está ausente; conflito
 * (telefone de outra empresa) cria um contato novo e grava
 * `deal.contact_identity_conflict` na timeline pra revisão manual; e duas
 * criações concorrentes com o mesmo telefone novo nunca duplicam o
 * `CrmContact` (mesma garantia de `crm/contacts/identity.integration.test.ts`,
 * agora vista pela ponta do negócio).
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// `getCurrentTenantId()` faz `await import("@/auth")` internamente (import
// tardio, de propósito — `lib/tenant/context.ts`). Sob `Promise.all` de
// duas `createDeal` concorrentes (teste 6), esse import dinâmico do MESMO
// especificador colide na resolução de módulos do Vitest
// (`Cannot find module .../next/server` — limitação do runner, não bug de
// produção; mesma causa raiz de `tarefas/repository.timer.integration.test.ts`
// e `tickets/queue-email.integration.test.ts`). Mockar o módulo inteiro
// evita o import dinâmico e a colisão.
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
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
import { createPipeline } from "./pipelines/repository";
import { createDeal } from "./repository";
import { listCommercialEvents } from "@backend/lib/comercial/eventos";

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const OUTRO_TENANT = `outro-${randomUUID().slice(0, 8)}`;

const createdPipelineIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];
const createdContactIds: string[] = [];

async function createTestPipeline() {
  // isDefault: false — mesmo motivo dos demais arquivos de teste de
  // `createDeal`: não mexe no pipeline padrão compartilhado.
  const pipeline = await createPipeline(TENANT_ID, SPACE, {
    name: `Pipeline de teste (contact-identity) ${randomUUID()}`,
    isDefault: false,
  });
  createdPipelineIds.push(pipeline.id);
  const stages = new Map(pipeline.stages.map((s) => [s.slug, s]));
  return { pipeline, newLead: stages.get("novo_lead")! };
}

function uniquePhone(): string {
  const suffix =
    Date.now().toString().slice(-8) + Math.floor(Math.random() * 90 + 10);
  return `11${suffix}`.slice(0, 11);
}

afterEach(async () => {
  const dealIds = createdDealIds.splice(0);
  if (dealIds.length) {
    await prisma.commercialFlowEvent.deleteMany({
      where: { dealId: { in: dealIds } },
    });
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  const contactIds = createdContactIds.splice(0);
  if (contactIds.length) {
    await prisma.crmContact.deleteMany({ where: { id: { in: contactIds } } });
  }
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  const pipelineIds = createdPipelineIds.splice(0);
  if (pipelineIds.length) {
    await prisma.pipeline.deleteMany({ where: { id: { in: pipelineIds } } });
  }
});

describe("createDeal — vinculação automática negócio↔contato (WhatsApp)", () => {
  it("1. cria e vincula um contato novo quando o telefone não bate com nada existente", async () => {
    const { newLead } = await createTestPipeline();
    const phone = uniquePhone();

    const deal = await createDeal({
      title: "Negócio via WhatsApp",
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
      contactWhatsapp: phone,
      contactName: "Fulano de Tal",
    });
    createdDealIds.push(deal.id);

    expect(deal.contactId).not.toBeNull();
    const contact = await prisma.crmContact.findUniqueOrThrow({
      where: { id: deal.contactId! },
    });
    createdContactIds.push(contact.id);
    expect(contact.whatsapp).toBe(phone);
    expect(contact.name).toBe("Fulano de Tal");
    expect(contact.tenantId).toBe(TENANT_ID);
    expect(contact.space).toBe(SPACE);

    const eventos = await listCommercialEvents({ dealId: deal.id });
    expect(eventos.some((e) => e.type === "deal.contact_linked")).toBe(true);
    // `metadata` não está no DTO público de `listCommercialEvents` (não é
    // pra timeline exibir); lido direto do Prisma só pra provar que a
    // marca `created: true` foi gravada.
    const linkado = await prisma.commercialFlowEvent.findFirstOrThrow({
      where: { dealId: deal.id, type: "deal.contact_linked" },
    });
    expect((linkado.metadata as Record<string, unknown>).created).toBe(true);
  });

  it("2. reutiliza contato existente compatível — não cria um segundo", async () => {
    const { newLead } = await createTestPipeline();
    const phone = uniquePhone();
    const existente = await prisma.crmContact.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        name: "Já Cadastrado",
        whatsapp: phone,
      },
    });
    createdContactIds.push(existente.id);

    const deal = await createDeal({
      title: "Negócio com contato já cadastrado",
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
      contactWhatsapp: phone,
    });
    createdDealIds.push(deal.id);

    expect(deal.contactId).toBe(existente.id);
    const total = await prisma.crmContact.count({
      where: { tenantId: TENANT_ID, space: SPACE, whatsapp: phone },
    });
    expect(total).toBe(1);
  });

  it("3. CRIAÇÃO MANUAL preservada: contactId explícito ignora contactWhatsapp por completo", async () => {
    const { newLead } = await createTestPipeline();
    const contatoEscolhido = await prisma.crmContact.create({
      data: { tenantId: TENANT_ID, space: SPACE, name: "Escolhido na tela" },
    });
    createdContactIds.push(contatoEscolhido.id);
    const phoneQueNaoDeveriaImportar = uniquePhone();

    const deal = await createDeal({
      title: "Negócio criado manualmente",
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
      contactId: contatoEscolhido.id,
      // Presente só pra provar que é IGNORADO quando contactId já veio —
      // não deveria criar nem vincular nenhum contato por telefone.
      contactWhatsapp: phoneQueNaoDeveriaImportar,
    });
    createdDealIds.push(deal.id);

    expect(deal.contactId).toBe(contatoEscolhido.id);
    const porTelefone = await prisma.crmContact.count({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        whatsapp: phoneQueNaoDeveriaImportar,
      },
    });
    expect(porTelefone).toBe(0); // nenhum contato novo criado a partir do telefone ignorado
  });

  it("4. telefone AUSENTE: negócio criado normalmente, sem contato nenhum vinculado", async () => {
    const { newLead } = await createTestPipeline();

    const deal = await createDeal({
      title: "Negócio sem WhatsApp",
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
    });
    createdDealIds.push(deal.id);

    expect(deal.contactId).toBeNull();
    const eventos = await listCommercialEvents({ dealId: deal.id });
    expect(eventos.some((e) => e.type === "deal.contact_linked")).toBe(false);
    expect(
      eventos.some((e) => e.type === "deal.contact_identity_conflict"),
    ).toBe(false);
  });

  it("5. CONFLITO: telefone já pertence a outra empresa — cria contato novo, vincula, e sinaliza revisão manual na timeline", async () => {
    const { newLead } = await createTestPipeline();
    const empresaA = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: "Empresa A",
        status: "LEAD",
      },
    });
    createdClientIds.push(empresaA.id);
    const empresaB = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: "Empresa B",
        status: "LEAD",
      },
    });
    createdClientIds.push(empresaB.id);
    const phone = uniquePhone();
    const contatoDaEmpresaA = await prisma.crmContact.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        name: "Contato da Empresa A",
        whatsapp: phone,
        clientId: empresaA.id,
      },
    });
    createdContactIds.push(contatoDaEmpresaA.id);

    const deal = await createDeal({
      title: "Negócio da Empresa B",
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
      clientId: empresaB.id,
      contactWhatsapp: phone,
      contactName: "Contato da Empresa B",
    });
    createdDealIds.push(deal.id);

    // Nunca associou o contato da empresa errada.
    expect(deal.contactId).not.toBe(contatoDaEmpresaA.id);
    const novoContato = await prisma.crmContact.findUniqueOrThrow({
      where: { id: deal.contactId! },
    });
    createdContactIds.push(novoContato.id);
    expect(novoContato.clientId).toBe(empresaB.id);

    // O contato antigo continua intocado.
    const original = await prisma.crmContact.findUniqueOrThrow({
      where: { id: contatoDaEmpresaA.id },
    });
    expect(original.clientId).toBe(empresaA.id);
    expect(original.name).toBe("Contato da Empresa A");

    // Sinalizado na timeline do negócio — "revisão manual", não bloqueio.
    const eventos = await listCommercialEvents({ dealId: deal.id });
    expect(
      eventos.some((e) => e.type === "deal.contact_identity_conflict"),
    ).toBe(true);
    const conflito = await prisma.commercialFlowEvent.findFirstOrThrow({
      where: { dealId: deal.id, type: "deal.contact_identity_conflict" },
    });
    expect((conflito.metadata as Record<string, unknown>).conflict).toBe(true);
  });

  it("6. concorrência real — dois negócios criados ao mesmo tempo com o MESMO telefone novo vinculam ao MESMO contato, nunca duplicam", async () => {
    const { newLead } = await createTestPipeline();
    const phone = uniquePhone();

    const [dealA, dealB] = await Promise.all([
      createDeal({
        title: "Negócio A (corrida)",
        pipelineId: newLead.pipelineId,
        stageId: newLead.id,
        contactWhatsapp: phone,
        contactName: "Corrida A",
      }),
      createDeal({
        title: "Negócio B (corrida)",
        pipelineId: newLead.pipelineId,
        stageId: newLead.id,
        contactWhatsapp: phone,
        contactName: "Corrida B",
      }),
    ]);
    createdDealIds.push(dealA.id, dealB.id);

    expect(dealA.contactId).not.toBeNull();
    expect(dealB.contactId).toBe(dealA.contactId); // mesmo contato nos dois negócios
    createdContactIds.push(dealA.contactId!);

    const total = await prisma.crmContact.count({
      where: { tenantId: TENANT_ID, space: SPACE, whatsapp: phone },
    });
    expect(total).toBe(1);
  });

  it("7. isolamento entre TENANTS — mesmo telefone em outro tenant não é reutilizado nem conflita", async () => {
    const { newLead } = await createTestPipeline();
    const phone = uniquePhone();
    const deOutroTenant = await prisma.crmContact.create({
      data: {
        tenantId: OUTRO_TENANT,
        space: SPACE,
        name: "De outro tenant",
        whatsapp: phone,
      },
    });
    createdContactIds.push(deOutroTenant.id);

    const deal = await createDeal({
      title: "Negócio do leadforge",
      pipelineId: newLead.pipelineId,
      stageId: newLead.id,
      contactWhatsapp: phone,
    });
    createdDealIds.push(deal.id);

    expect(deal.contactId).not.toBe(deOutroTenant.id);
    const contato = await prisma.crmContact.findUniqueOrThrow({
      where: { id: deal.contactId! },
    });
    createdContactIds.push(contato.id);
    expect(contato.tenantId).toBe(TENANT_ID);

    const eventos = await listCommercialEvents({ dealId: deal.id });
    // Tenant diferente não é "conflito" — é escopo diferente, criação normal.
    expect(
      eventos.some((e) => e.type === "deal.contact_identity_conflict"),
    ).toBe(false);
  });
});
