/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `./repository.accept.integration.test.ts`.
 *
 * PR9C (item 1/13): o PATCH genérico do painel (`updateProposal`) hoje
 * conseguia escrever `status: "ACCEPTED"` a partir de QUALQUER status —
 * inclusive terminais como REJECTED/EXPIRED/CANCELLED/COMPLETED — porque
 * não passava por `canTransition` (só `acceptOrDeclineProposal`, o aceite
 * PÚBLICO, checava isso). Como ACCEPTED dispara efeitos reais (gera
 * Contract, sincroniza Invoice avulsa), essa ausência de guard permitia um
 * PATCH indevido reabrir uma proposta morta e cobrar/contratar de novo.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.accepted-guard.integration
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

vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  // O aceite avulso agora envia a cobrança inicial na hora (FIX.12): nenhum
  // teste alcança SMTP real.
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import type { Prisma, ProposalStatus } from "@prisma/client";
import type { ProposalItem } from "./types";
import { updateProposal } from "./repository";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Guard ACCEPTED ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestProposal(params: {
  clientId: string;
  status: ProposalStatus;
}) {
  const item: ProposalItem = {
    kind: "service",
    refId: randomUUID(),
    name: "Serviço de teste",
    price: 500,
    billingType: "ONE_TIME",
  };
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      shareToken: randomUUID(),
      title: `Proposta de teste (guard) ${randomUUID()}`,
      items: [item] as unknown as Prisma.InputJsonValue,
      total: 500,
      status: params.status,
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

describe("updateProposal (PATCH genérico do painel) — guard de transição pra ACCEPTED (PR9C item 1/13)", () => {
  it.each(["REJECTED", "EXPIRED", "CANCELLED", "COMPLETED"] as const)(
    "bloqueia %s → ACCEPTED mesmo pelo PATCH genérico do painel, sem gerar nenhum artefato",
    async (fromStatus) => {
      const client = await createTestClient();
      const proposal = await createTestProposal({
        clientId: client.id,
        status: fromStatus,
      });

      await expect(
        updateProposal(proposal.id, { status: "ACCEPTED" }, "user-a", SPACE),
      ).rejects.toThrow(/não pode ser marcada como aceita/);

      const after = await prisma.proposal.findUniqueOrThrow({
        where: { id: proposal.id },
      });
      expect(after.status).toBe(fromStatus);

      const invoices = await prisma.invoice.findMany({
        where: { proposalId: proposal.id },
      });
      expect(invoices).toHaveLength(0);
    },
  );

  it.each(["SENT", "VIEWED", "DRAFT"] as const)(
    "permite %s → ACCEPTED pelo PATCH do painel (DRAFT é correção administrativa legítima, fora do escopo deste guard — item 13)",
    async (fromStatus) => {
      const client = await createTestClient();
      const proposal = await createTestProposal({
        clientId: client.id,
        status: fromStatus,
      });

      const result = await updateProposal(
        proposal.id,
        { status: "ACCEPTED" },
        "user-a",
        SPACE,
      );
      expect(result.status).toBe("ACCEPTED");

      const invoices = await prisma.invoice.findMany({
        where: { proposalId: proposal.id },
      });
      expect(invoices).toHaveLength(1);
    },
  );
});
