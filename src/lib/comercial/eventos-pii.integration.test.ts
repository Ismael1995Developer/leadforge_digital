/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../propostas/repository.accept.integration.test.ts`.
 *
 * Hotfix PR9D (item 9, A e C): prova que a timeline comercial
 * (`CommercialFlowEvent`) nunca leva PII — mesmo quando o dado de origem
 * (e-mail inválido do cliente, IP/User-Agent do aceite) existe de verdade
 * em algum lugar (Client, Proposal). A auditoria própria de cada entidade
 * (Proposal.acceptedIp/acceptedUserAgent, Contract.signedByName/signedIp —
 * ver `contratos/repository.sign.integration.test.ts`) é preservada; só a
 * TIMELINE nunca duplica esses valores.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- eventos-pii.integration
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
// Aceite recorrente TENTA gerar/enviar o contrato — sem SMTP configurado em
// teste, mesma justificativa/mock já usado em outros arquivos deste fluxo.
vi.mock("@/lib/email/sender", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { ProposalItem } from "@/lib/propostas/types";
import { acceptOrDeclineProposal } from "@/lib/propostas/repository";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];

async function createTestClient(
  overrides: Partial<Prisma.ClientCreateInput> = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste PII ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      ...overrides,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestProposal(params: {
  clientId: string;
  billingType: "ONE_TIME" | "RECURRING";
  price: number;
}) {
  const item: ProposalItem = {
    kind: "service",
    refId: randomUUID(),
    name: "Serviço de teste (PII)",
    price: params.price,
    billingType: params.billingType,
  };
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      shareToken: randomUUID(),
      title: `Proposta de teste (PII) ${randomUUID()}`,
      items: [item] as unknown as Prisma.InputJsonValue,
      total: params.price,
      status: "SENT",
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

async function cleanup() {
  const proposalIds = createdProposalIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  if (proposalIds.length) {
    await prisma.commercialFlowEvent.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
    await prisma.invoice.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
    await prisma.contract.deleteMany({
      where: { proposalId: { in: proposalIds } },
    });
    await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
}

afterEach(async () => {
  await cleanup();
});

describe("hotfix PR9D (item 9, A) — contract.generation_blocked nunca leva o e-mail do cliente pra timeline", () => {
  it("cliente com e-mail real, mas inválido (com espaço): o evento é gravado, mas nunca contém o e-mail — só o clientId", async () => {
    // E-mail REALISTA (não null) que falha em `isValidContractEmail`
    // (contém espaço) — precisa existir de verdade pra provar que o bug
    // não é só "nunca loga null", é "nunca loga o VALOR real".
    const invalidEmail = "cliente real@example.com";
    const client = await createTestClient({
      email: invalidEmail,
      personType: "PJ",
      cpfCnpj: "00000000000191",
    });
    const proposal = await createTestProposal({
      clientId: client.id,
      billingType: "RECURRING",
      price: 1500,
    });

    const result = await acceptOrDeclineProposal(
      proposal.shareToken as string,
      "ACCEPT",
      { ip: "198.51.100.7", userAgent: "vitest-pii", paymentMethod: "pix" },
    );
    expect(result.status).toBe("ACCEPTED");
    expect(result.contractWarning).toMatch(/e-mail válido/);

    const blockedEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "contract.generation_blocked" },
    });
    expect(blockedEvents).toHaveLength(1);

    const serialized = JSON.stringify(blockedEvents[0]);
    expect(serialized).not.toContain(invalidEmail);

    const metadata = blockedEvents[0].metadata as { clientId?: string } | null;
    expect(metadata).toEqual({ clientId: client.id });
  });
});

describe("hotfix PR9D (item 9, C) — proposal.accepted preserva a auditoria na Proposal, nunca na timeline", () => {
  it("aceite avulso com IP/User-Agent reais: Proposal.acceptedIp/acceptedUserAgent preservados; proposal.accepted na timeline sem nenhum dos dois", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      billingType: "ONE_TIME",
      price: 500,
    });

    const audit = {
      ip: "203.0.113.99",
      userAgent: "Mozilla/5.0 (PII-hardening-accept-test)",
      paymentMethod: "boleto",
    };
    const result = await acceptOrDeclineProposal(
      proposal.shareToken as string,
      "ACCEPT",
      audit,
    );
    expect(result.status).toBe("ACCEPTED");

    // Auditoria própria da Proposal preservada — continua lá, onde sempre
    // viveu (item 4: nunca migra pra timeline, nunca é apagada).
    const proposalRow = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(proposalRow.acceptedIp).toBe(audit.ip);
    expect(proposalRow.acceptedUserAgent).toBe(audit.userAgent);

    const acceptedEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.accepted" },
    });
    expect(acceptedEvents).toHaveLength(1);

    const serialized = JSON.stringify(acceptedEvents[0]);
    expect(serialized).not.toContain(audit.ip);
    expect(serialized).not.toContain(audit.userAgent);
  });
});
