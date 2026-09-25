/**
 * Testes de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção deliberada de src/lib/contratos/repository.sign.integration.test.ts
 * (cuja infra de mocks/helpers este arquivo reaproveita): faturamento real
 * não dá pra provar com mock de Prisma.
 *
 * Cobre a rota administrativa POST /reprocessar-cobranca — a recuperação
 * explícita de faturamento incompleto num Contract já SIGNED, sem reassinar,
 * sem recriar o Contract, sem tocar na Proposal/ativação de serviços. A rota
 * só resolve `space`/`proposalId`/`contractId` a partir da sessão + do
 * Contract carregado pelo `id` da URL — nunca de input do chamador.
 *
 * `auth`/`getActiveSpaceId` são reafirmados em beforeEach (não só na fábrica
 * do vi.mock): vi.restoreAllMocks() no afterEach zera a implementação desses
 * vi.fn() entre testes, e sem reafirmar, a partir do 2º teste requireAuth()
 * vê `user` undefined e todo teste subsequente vira 401.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- reprocessar-cobranca/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn(),
    getActiveSpace: vi.fn(),
  };
});
vi.mock("@/lib/email/sender", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

// Falha injetada seletivamente por lineType, controlada por teste — evita a
// dança doMock/resetModules/reimport (que reseta também os mocks acima) só
// pra alternar entre "falha" e "comportamento real".
let failLineType: "SETUP" | "RECURRING_FEE" | null = null;
vi.mock("@/lib/financeiro/repository", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/financeiro/repository")>();
  return {
    ...actual,
    createInvoice: vi.fn(
      async (
        input: Parameters<typeof actual.createInvoice>[0],
        userId?: string,
        space?: string,
      ) => {
        if (failLineType && input.lineType === failLineType) {
          throw new Error(`falha simulada na criação da ${failLineType}`);
        }
        return actual.createInvoice(
          input,
          userId,
          space as Parameters<typeof actual.createInvoice>[2],
        );
      },
    ),
  };
});

import { auth } from "@/auth";
import { getActiveSpaceId, getActiveSpace } from "@/lib/spaces/server";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@/lib/spaces/config";
import type { ProposalItem } from "@/lib/propostas/types";
import {
  createContract,
  markSentByShareToken,
  signContractByShareToken,
} from "@/lib/contratos/repository";
import { POST } from "./route";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];
const createdContractIds: string[] = [];

async function createTestClient(
  overrides: Partial<Prisma.ClientCreateInput> = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Reprocessar ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      personType: "PJ",
      cpfCnpj: "00000000000191",
      ...overrides,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestProposal(params: {
  clientId: string;
  price: number;
  setupPrice?: number;
  paymentMethod?: string;
  space?: string;
}) {
  const item: ProposalItem = {
    kind: "service",
    refId: randomUUID(),
    name: "Serviço de teste (reprocessar cobrança)",
    price: params.price,
    billingType: "RECURRING",
    setupPrice: params.setupPrice ?? null,
  };
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: params.space ?? SPACE,
      clientId: params.clientId,
      shareToken: randomUUID(),
      title: `Proposta de teste (reprocessar cobrança) ${randomUUID()}`,
      items: [item] as unknown as Prisma.InputJsonValue,
      total: params.price,
      status: "ACCEPTED",
      paymentMethod: params.paymentMethod ?? null,
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

/** Gera o Contract, leva a SENT e assina — mesmo caminho de produção
 *  (createContract → markSentByShareToken → signContractByShareToken). */
async function createSignedContract(proposalId: string, space: SpaceId) {
  const contract = await createContract(
    { proposalId, duration: "MONTHLY", startDate: todayStr(), autoRenew: true },
    undefined,
    space,
  );
  createdContractIds.push(contract.id);
  const sent = await markSentByShareToken(contract.shareToken as string);
  if (!sent) throw new Error("markSentByShareToken não encontrou o contrato");
  return signContractByShareToken(sent.shareToken as string, {
    ip: "127.0.0.1",
    userAgent: "vitest-reprocessar",
    signedByName: "Cliente Teste",
    signedByDocument: "00000000000191",
  });
}

/** Contract SIGNED sem proposalId — não passa por createContract (que sempre
 *  vincula uma proposta), simula um registro legado/manual. */
async function createSignedContractWithoutProposal(clientId: string) {
  const start = new Date();
  const end = new Date(start);
  end.setMonth(end.getMonth() + 1);
  const contract = await prisma.contract.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      title: "Contrato de teste sem proposta",
      duration: "MONTHLY",
      startDate: start,
      endDate: end,
      status: "SIGNED",
      content: "conteúdo de teste",
    },
  });
  createdContractIds.push(contract.id);
  return contract;
}

async function cleanup() {
  const proposalIds = createdProposalIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  const contractIds = createdContractIds.splice(0);
  if (
    proposalIds.length === 0 &&
    clientIds.length === 0 &&
    contractIds.length === 0
  ) {
    return;
  }

  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [
        { proposalId: { in: proposalIds } },
        { contractId: { in: contractIds } },
      ],
    },
  });
  await prisma.task.deleteMany({ where: { contractId: { in: contractIds } } });
  await prisma.contractedService.deleteMany({
    where: { contractId: { in: contractIds } },
  });
  // spawnNextOccurrence não copia proposalId pras ocorrências futuras da
  // recorrente — só contractId (achado da tarefa anterior). O OR cobre as
  // duas origens.
  await prisma.invoice.deleteMany({
    where: {
      OR: [
        { proposalId: { in: proposalIds } },
        { contractId: { in: contractIds } },
      ],
    },
  });
  // ContractVersion cascade ao apagar Contract.
  await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
  await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  for (const clientId of clientIds) {
    await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
  }
}

beforeEach(() => {
  failLineType = null;
  vi.mocked(auth).mockResolvedValue({
    user: { id: "admin-teste-reprocessar" },
  } as never);
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue({ id: SPACE } as never);
});

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

function postReq(id: string) {
  return {
    req: new NextRequest(
      `http://localhost/api/painel/contratos/${id}/reprocessar-cobranca`,
      { method: "POST" },
    ),
    ctx: { params: Promise.resolve({ id }) },
  };
}

describe("POST /api/painel/contratos/[id]/reprocessar-cobranca — integração Postgres real", () => {
  it("1. Contract SIGNED com SETUP faltante → cria somente a SETUP", async () => {
    failLineType = "SETUP";
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 1700,
      setupPrice: 280,
      paymentMethod: "pix",
    });
    const signed = await createSignedContract(proposal.id, SPACE);

    let invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    // RECURRING_FEE materializa o ano inteiro (mesma recurringGroupId) — o
    // invariante é 1 série, toda ela RECURRING_FEE.
    expect(invoices.length).toBeGreaterThan(0);
    expect(invoices.every((i) => i.lineType === "RECURRING_FEE")).toBe(true);
    expect(new Set(invoices.map((i) => i.recurringGroupId)).size).toBe(1);
    const recurringFeeIdsBefore = invoices.map((i) => i.id).sort();

    failLineType = null;
    const { req, ctx } = postReq(signed.id);
    const res = await POST(req, ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.created).toBe(1);

    invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices.some((i) => i.lineType === "SETUP")).toBe(true);
    // RECURRING_FEE permanece exatamente o MESMO conjunto de antes — não
    // recriada nem duplicada pelo reprocessamento.
    const recurringFeeInvoices = invoices
      .filter((i) => i.lineType === "RECURRING_FEE")
      .map((i) => i.id)
      .sort();
    expect(recurringFeeInvoices).toEqual(recurringFeeIdsBefore);
    expect(invoices).toHaveLength(recurringFeeIdsBefore.length + 1);
  });

  it("2. Contract SIGNED completamente faturado → created: 0", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 1300,
      setupPrice: 200,
      paymentMethod: "boleto",
    });
    const signed = await createSignedContract(proposal.id, SPACE);

    const invoicesBefore = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    // RECURRING_FEE materializa o ano inteiro; SETUP fica em 1 linha.
    expect(invoicesBefore.some((i) => i.lineType === "SETUP")).toBe(true);
    const totalBefore = invoicesBefore.length;

    const { req, ctx } = postReq(signed.id);
    const res = await POST(req, ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).created).toBe(0);

    const invoicesAfter = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoicesAfter).toHaveLength(totalBefore);
  });

  it("3. duas chamadas consecutivas → segunda created: 0, sem duplicar nada", async () => {
    failLineType = "SETUP";
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 1100,
      setupPrice: 190,
      paymentMethod: "pix",
    });
    const signed = await createSignedContract(proposal.id, SPACE);
    failLineType = null;

    const first = postReq(signed.id);
    const resFirst = await POST(first.req, first.ctx);
    expect((await resFirst.json()).created).toBe(1);

    const second = postReq(signed.id);
    const resSecond = await POST(second.req, second.ctx);
    expect(resSecond.status).toBe(200);
    expect((await resSecond.json()).created).toBe(0);

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    const recurringFeeInvoices = invoices.filter(
      (i) => i.lineType === "RECURRING_FEE",
    );
    const setupInvoices = invoices.filter((i) => i.lineType === "SETUP");
    // RECURRING_FEE materializa o ano inteiro (1 série, várias linhas);
    // SETUP nunca materializa — continua exatamente 1 linha, criada só uma
    // vez mesmo com as duas chamadas.
    expect(recurringFeeInvoices.length).toBeGreaterThan(0);
    expect(
      new Set(recurringFeeInvoices.map((i) => i.recurringGroupId)).size,
    ).toBe(1);
    expect(setupInvoices).toHaveLength(1);
  });

  it("4. Contract não SIGNED (SENT) → rejeita com 400, sem criar Invoice", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 900,
      setupPrice: 150,
      paymentMethod: "pix",
    });
    const contract = await createContract(
      {
        proposalId: proposal.id,
        duration: "MONTHLY",
        startDate: todayStr(),
        autoRenew: true,
      },
      undefined,
      SPACE,
    );
    createdContractIds.push(contract.id);
    const sent = await markSentByShareToken(contract.shareToken as string);
    expect(sent?.status).toBe("SENT");

    const { req, ctx } = postReq(contract.id);
    const res = await POST(req, ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/assinado/);

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(0);
  });

  it("5. Contract de outro space (solar) → não encontrado (404) pro space ativo (marketing)", async () => {
    const client = await createTestClient({ space: "solar" });
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 2100,
      setupPrice: 350,
      paymentMethod: "pix",
      space: "solar",
    });
    const signed = await createSignedContract(proposal.id, "solar");

    // getActiveSpaceId mockado fixo em "marketing" (beforeEach) — o Contract
    // existe, mas em "solar". A rota nunca deve vazar dado de outro space.
    const { req, ctx } = postReq(signed.id);
    const res = await POST(req, ctx);
    expect(res.status).toBe(404);
  });

  it("6. Contract SIGNED sem proposalId → rejeita com 400, sem tocar em Invoice", async () => {
    const client = await createTestClient();
    const contract = await createSignedContractWithoutProposal(client.id);

    const { req, ctx } = postReq(contract.id);
    const res = await POST(req, ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/proposta de origem/);
  });
});
