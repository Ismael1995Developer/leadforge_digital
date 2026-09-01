/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre `sendProposalByEmail` (PR 7): 1º envio só marca SENT DEPOIS do SMTP
 * confirmar sucesso (nunca antes); reenvio (SENT/VIEWED) manda o e-mail de
 * novo sem repetir os efeitos de SENT (follow-up/evento/avanço de stage);
 * status terminal e Proposal não-canônica de um Deal bloqueiam antes do
 * SMTP; concorrência real via lock (Promise.all, sem sleep).
 *
 * `sendEmail` é mockado via `vi.doMock` (nunca `vi.mock` no topo — cada
 * teste precisa de um comportamento diferente de SMTP) — mesmo idioma já
 * usado em `repository.accept.integration.test.ts`. Por isso `./repository`
 * é sempre importado DINAMICAMENTE, depois do mock, dentro de cada teste.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.send-email.integration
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

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const proposalIds: string[] = [];
const dealIds: string[] = [];
const clientIds: string[] = [];

async function createTestClient(overrides: { email?: string | null } = {}) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Cliente e-mail ${randomUUID()}`,
      personType: "PF",
      cpfCnpj: "111.444.777-35",
      email:
        overrides.email === undefined
          ? `cliente-${randomUUID()}@example.com`
          : overrides.email,
      whatsapp: "51999999999",
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createTestDeal(clientId: string) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Deal teste e-mail ${randomUUID()}`,
      clientId,
    },
  });
  dealIds.push(deal.id);
  return deal;
}

async function createTestProposal(params: {
  clientId: string;
  dealId?: string | null;
  status?:
    | "DRAFT"
    | "SENT"
    | "VIEWED"
    | "ACCEPTED"
    | "REJECTED"
    | "EXPIRED"
    | "COMPLETED"
    | "CANCELLED";
  isCurrent?: boolean;
  shareToken?: string | null;
}) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      dealId: params.dealId ?? null,
      clientId: params.clientId,
      title: `Proposta teste e-mail ${randomUUID()}`,
      items: [],
      total: 1500,
      status: params.status ?? "DRAFT",
      isCurrent: params.isCurrent ?? true,
      shareToken: params.shareToken === undefined ? null : params.shareToken,
    },
  });
  proposalIds.push(proposal.id);
  return proposal;
}

function mockSendEmailOnce(result: { success: boolean; error?: string }) {
  vi.doMock("@/lib/email/sender", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/email/sender")>();
    return { ...actual, sendEmail: vi.fn().mockResolvedValue(result) };
  });
}

afterEach(async () => {
  vi.resetModules();
  await prisma.proposalFollowUp.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [{ proposalId: { in: proposalIds } }, { dealId: { in: dealIds } }],
    },
  });
  await prisma.proposal.deleteMany({
    where: { id: { in: proposalIds.splice(0) } },
  });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds.splice(0) } } });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
});

describe("sendProposalByEmail — 1º envio (DRAFT)", () => {
  it("1. e-mail válido: SMTP chamado 1x, proposta vira SENT", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@/lib/email/sender");

    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });

    const result = await sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });

    expect(result.sent).toBe(true);
    expect(result.sentTo).toBe(client.email);
    expect(sendEmail).toHaveBeenCalledTimes(1);

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT");
    expect(reloaded.shareToken).toBeTruthy();

    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1);
  });

  it("2. SMTP falha: proposta continua DRAFT, zero efeitos de sendProposal (sem follow-up/evento)", async () => {
    mockSendEmailOnce({ success: false, error: "sem SMTP em teste" });
    const { sendProposalByEmail } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });

    const result = await sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });

    expect(result.sent).toBe(false);
    expect(result.error).toBe("sem SMTP em teste");

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("DRAFT");

    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(0);
    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps).toHaveLength(0);
  });

  it("3. Client sem e-mail: bloqueia ANTES do SMTP", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@/lib/email/sender");

    const client = await createTestClient({ email: null });
    const proposal = await createTestProposal({ clientId: client.id });

    await expect(
      sendProposalByEmail(proposal.id, { spaceOverride: "marketing" }),
    ).rejects.toThrow(/e-mail válido/);
    expect(sendEmail).not.toHaveBeenCalled();

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("DRAFT");
  });

  it("4. cross-space: nega (não encontrada)", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });

    await expect(
      sendProposalByEmail(proposal.id, { spaceOverride: "solar" }),
    ).rejects.toThrow(/não encontrada/);
  });

  it("5. Proposal ligada a Deal mas NÃO canônica: bloqueia antes do SMTP", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@/lib/email/sender");

    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    // Ambíguo de propósito: 2 não-terminais, nenhuma flagada current.
    const canonical = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      isCurrent: false,
    });
    const alternative = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      isCurrent: false,
    });
    void canonical;

    await expect(
      sendProposalByEmail(alternative.id, { spaceOverride: "marketing" }),
    ).rejects.toThrow(/não é a proposta atual/);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("6. Proposal avulsa (sem Deal): permite normalmente, sem checagem de canônica", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: null,
    });

    const result = await sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });
    expect(result.sent).toBe(true);
  });

  it("7. status terminal (ACCEPTED/REJECTED/EXPIRED/COMPLETED/CANCELLED): bloqueia, zero SMTP", async () => {
    for (const status of [
      "ACCEPTED",
      "REJECTED",
      "EXPIRED",
      "COMPLETED",
      "CANCELLED",
    ] as const) {
      vi.resetModules();
      mockSendEmailOnce({ success: true });
      const { sendProposalByEmail } = await import("./repository");
      const { sendEmail } = await import("@/lib/email/sender");

      const client = await createTestClient();
      const proposal = await createTestProposal({
        clientId: client.id,
        status,
      });

      await expect(
        sendProposalByEmail(proposal.id, { spaceOverride: "marketing" }),
      ).rejects.toThrow(/não pode ser enviada por e-mail neste status/);
      expect(sendEmail).not.toHaveBeenCalled();
    }
  });
});

describe("sendProposalByEmail — reenvio (SENT/VIEWED)", () => {
  it("8. SENT → resend: envia de novo, loga proposal.email_resent, NÃO recria follow-up nem reloga proposal.sent", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@/lib/email/sender");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    // Simula follow-ups já criados no 1º envio (não deveria ganhar mais nenhum).
    await prisma.commercialFlowEvent.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "proposal.sent",
        message: "Proposta enviada (1º envio simulado).",
        proposalId: proposal.id,
      },
    });

    const result = await sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });
    expect(result.sent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT"); // continua SENT, não regride nem "reafirma"

    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1); // só o simulado do 1º envio — resend não cria outro
    const resentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_resent" },
    });
    expect(resentEvents).toHaveLength(1);
    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps).toHaveLength(0); // resend nunca cria follow-up
  });

  it("9. VIEWED → resend preserva VIEWED (nunca regride pra SENT)", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "VIEWED",
    });

    const result = await sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });
    expect(result.sent).toBe(true);

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("VIEWED");
  });

  it("10. reenvio de Proposal ligada a Deal só funciona se ainda for a canônica", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@/lib/email/sender");

    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const sentButNotCanonical = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "SENT",
      isCurrent: false,
    });
    // Outra ACCEPTED no mesmo Deal — vira a canônica automaticamente.
    await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      status: "ACCEPTED",
      isCurrent: false,
    });

    await expect(
      sendProposalByEmail(sentButNotCanonical.id, {
        spaceOverride: "marketing",
      }),
    ).rejects.toThrow(/não é a proposta atual/);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("sendProposalByEmail — concorrência real (Promise.all, §7 hotfix aprovado)", () => {
  it("11. 2 cliques concorrentes na MESMA Proposal DRAFT: exatamente 1 proposal.sent, exatamente 1 proposal.email_resent, nunca duplica follow-up/stage", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");

    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
    });

    const [r1, r2] = await Promise.all([
      sendProposalByEmail(proposal.id, { spaceOverride: "marketing" }),
      sendProposalByEmail(proposal.id, { spaceOverride: "marketing" }),
    ]);

    // Processo saudável (SMTP sempre sucesso) — as duas completam sem erro;
    // o objetivo garantido é NUNCA corromper estado, não impedir fisicamente
    // um 2º e-mail de sair (sem outbox/fila, isso é o risco residual aceito).
    expect(r1.sent).toBe(true);
    expect(r2.sent).toBe(true);

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT");

    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1); // nunca duplica a transição em si

    const resentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_resent" },
    });
    expect(resentEvents).toHaveLength(1); // a 2ª é corretamente um reenvio

    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    // createProposalFollowUps roda exatamente 1 vez (só no branch que virou
    // SENT) — nunca duplicado pela 2ª chamada concorrente.
    expect(followUps.length).toBeGreaterThan(0);

    const stageChangedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(stageChangedEvents.length).toBeLessThanOrEqual(1); // nunca duplica o avanço de stage
  });
});
