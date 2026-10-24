/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção deliberada dos demais `*.integration.test.ts` do projeto
 * (concorrência real de banco não dá pra provar com mock de Prisma).
 *
 * Cobre o lock `contract-create` (PR9A) — `createContract` (contratos/
 * repository.ts) hoje faz `findFirst(active)` + `create` sem transação nem
 * advisory lock; duas chamadas concorrentes pra MESMA Proposal (duplo
 * aceite, ou o botão manual "gerar contrato" disputando com o pós-aceite
 * automático) podiam ambas passar pela checagem antes de qualquer uma
 * commitar, criando 2 Contracts pra mesma proposta.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.create-lock.integration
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
// O aceite gera o contrato e o envia por e-mail (`sendContract`). Sem este
// mock, o aceite do teste 8 chegava ao `sendEmail` real — hoje barrado pela
// trava de teste (test/guard-smtp.ts), que reprova quem depende dela.
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...actual,
    // Implementação no próprio vi.fn: sobrevive ao restoreAllMocks do afterEach.
    sendEmail: vi.fn(async () => ({ success: true })),
  };
});

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@backend/lib/spaces/config";
import { sendEmail } from "@backend/lib/email/sender";
import { createContract } from "./repository";
import { acceptOrDeclineProposal } from "@backend/lib/propostas/repository";
import type { ProposalItem } from "@backend/lib/propostas/types";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];

async function createTestClient(
  overrides: Partial<Prisma.ClientCreateInput> = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste lock de contrato ${randomUUID()}`,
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
  status: "SENT" | "ACCEPTED";
  shareToken?: string;
}) {
  const items: ProposalItem[] = [
    {
      kind: "service",
      refId: randomUUID(),
      name: "Serviço de teste (lock de contrato)",
      price: 500,
      billingType: "RECURRING",
    },
  ];
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      shareToken: params.shareToken ?? randomUUID(),
      title: `Proposta de teste (lock de contrato) ${randomUUID()}`,
      items: items as unknown as Prisma.InputJsonValue,
      total: 500,
      status: params.status,
      validUntil: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

/**
 * Segura o MESMO lock advisory que `createContract` disputa
 * (`contract-create:<tenant>:<space>:<proposalId>`) e, ainda segurando,
 * commita a criação REAL de um Contract — técnica já usada nesta base pra
 * provar concorrência real e determinística (Postgres de verdade, sem
 * mock): quem chama `createContract` depois só entra DEPOIS do commit
 * abaixo, nunca por coincidência de timing.
 */
function holdContractCreateLockAndWrite(
  tenantId: string,
  space: string,
  proposalId: string,
  write: (tx: Prisma.TransactionClient) => Promise<unknown>,
) {
  let release!: () => void;
  const canRelease = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked!: () => void;
  const isLocked = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const key = `contract-create:${tenantId}:${space}:${proposalId}`;
  const held = prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
    await write(tx);
    locked();
    await canRelease;
  });
  return { release, isLocked, held };
}

async function cleanup() {
  const proposalIds = createdProposalIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  if (proposalIds.length === 0 && clientIds.length === 0) return;

  const contracts = await prisma.contract.findMany({
    where: { proposalId: { in: proposalIds } },
    select: { id: true },
  });
  const contractIds = contracts.map((c) => c.id);

  await prisma.commercialFlowEvent.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  await prisma.invoice.deleteMany({
    where: {
      OR: [
        { proposalId: { in: proposalIds } },
        { contractId: { in: contractIds } },
      ],
    },
  });
  await prisma.contract.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  for (const clientId of clientIds) {
    await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
  }
}

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

describe("createContract — lock contract-create (PR9A)", () => {
  it("5/7. duas chamadas concorrentes de createContract pra MESMA Proposal: exatamente 1 Contract, a 2ª retorna o existente", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "ACCEPTED",
    });

    let existingContractId!: string;
    const { release, isLocked, held } = holdContractCreateLockAndWrite(
      TENANT_ID,
      SPACE,
      proposal.id,
      async (tx) => {
        const created = await tx.contract.create({
          data: {
            tenantId: TENANT_ID,
            space: SPACE,
            clientId: client.id,
            proposalId: proposal.id,
            shareToken: randomUUID(),
            title: proposal.title,
            duration: "MONTHLY",
            startDate: new Date(),
            endDate: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30),
            content: "conteúdo de teste (lock)",
          },
        });
        existingContractId = created.id;
      },
    );
    await isLocked;

    // "worker B" (segunda chamada, concorrente) — precisa esperar o MESMO
    // lock que "A" (o write acima) já segura.
    const pendingB = createContract(
      {
        proposalId: proposal.id,
        duration: "MONTHLY",
        startDate: todayStr(),
        autoRenew: true,
      },
      undefined,
      SPACE,
    );

    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    const resultB = await pendingB;

    // B nunca cria um 2º — vê o que A criou sob o MESMO lock e retorna ele.
    expect(resultB.id).toBe(existingContractId);

    const allContracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id, deletedAt: null },
    });
    expect(allContracts).toHaveLength(1);
  });

  it("9. createContract manual × geração automática pós-aceite pra MESMA Proposal já ACCEPTED: um único Contract ativo", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "ACCEPTED",
    });

    // "Automático" (pós-aceite) segura o lock primeiro e commita de
    // verdade — simula generateAndSendContractForAccepted → createContract
    // vencendo a corrida.
    let autoContractId!: string;
    const { release, isLocked, held } = holdContractCreateLockAndWrite(
      TENANT_ID,
      SPACE,
      proposal.id,
      async (tx) => {
        const created = await tx.contract.create({
          data: {
            tenantId: TENANT_ID,
            space: SPACE,
            clientId: client.id,
            proposalId: proposal.id,
            shareToken: randomUUID(),
            title: proposal.title,
            duration: "YEARLY",
            startDate: new Date(),
            endDate: new Date(Date.now() + 1000 * 60 * 60 * 24 * 365),
            content: "conteúdo de teste (automático pós-aceite)",
          },
        });
        autoContractId = created.id;
      },
    );
    await isLocked;

    // "Manual" — um operador clicando "gerar contrato" pra mesma Proposal
    // enquanto o pós-aceite automático já está no meio do caminho.
    const pendingManual = createContract(
      {
        proposalId: proposal.id,
        duration: "MONTHLY",
        startDate: todayStr(),
        autoRenew: true,
      },
      undefined,
      SPACE,
    );

    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    const manualResult = await pendingManual;

    expect(manualResult.id).toBe(autoContractId);
    const allContracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id, deletedAt: null },
    });
    expect(allContracts).toHaveLength(1);
  });
});

describe("Aceite de Proposal recorrente — accept × accept concorrentes (PR9A, item 8)", () => {
  it("8. duas chamadas concorrentes tentando aceitar a MESMA Proposal recorrente: ACCEPTED 1x, Contract ativo 1x, proposal.accepted 1x", async () => {
    const client = await createTestClient();
    const shareToken = randomUUID();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
      shareToken,
    });

    const audit = { ip: null, userAgent: null, paymentMethod: null };
    const results = await Promise.allSettled([
      acceptOrDeclineProposal(shareToken, "ACCEPT", audit),
      acceptOrDeclineProposal(shareToken, "ACCEPT", audit),
    ]);

    // O claim de status (updateProposal) garante que só UMA chamada vence a
    // transição e roda os efeitos (contrato, e-mail, evento). FIX.12: a que
    // perde a corrida NÃO é mais erro — aceite repetido devolve 200 com o mesmo
    // próximo passo, sem regravar nem repetir nada.
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    expect(fulfilled).toHaveLength(2);
    for (const r of fulfilled) {
      if (r.status === "fulfilled") expect(r.value.status).toBe("ACCEPTED");
    }

    const final = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(final.status).toBe("ACCEPTED");

    const contracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id, deletedAt: null },
    });
    expect(contracts).toHaveLength(1);

    const acceptedEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.accepted" },
    });
    expect(acceptedEvents).toHaveLength(1);
    // Um contrato, um e-mail — e pelo mock, nunca pelo SMTP.
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
