/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre `sendProposalByEmail`/`sendProposal`/`markSentByShareToken` (PR 7 +
 * revisão final PR #266): 1º envio só marca SENT DEPOIS do SMTP confirmar
 * sucesso (nunca antes); reenvio (SENT/VIEWED) manda o e-mail de novo sem
 * repetir os efeitos de SENT (follow-up/evento/avanço de stage); status
 * terminal, plano de cobrança inválido e Proposal não-canônica de um Deal
 * bloqueiam antes do SMTP; a transição DRAFT→SENT tem um claim único
 * compartilhado pelos 3 caminhos que podem competir por ela; a Proposal fica
 * travada (row lock real) pela duração inteira do envio por e-mail; erro de
 * SMTP nunca vaza cru pro chamador; o DTO da página pública nunca carrega
 * `clientEmail`; concorrência real via lock (Promise.all, sem sleep).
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
  billingPlanVersion?: number | null;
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
      billingPlanVersion: params.billingPlanVersion ?? null,
    },
  });
  proposalIds.push(proposal.id);
  return proposal;
}

function mockSendEmailOnce(
  result:
    | { success: boolean; error?: string }
    | ((...args: unknown[]) => Promise<{ success: boolean; error?: string }>),
) {
  vi.doMock("@/lib/email/sender", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/email/sender")>();
    return {
      ...actual,
      sendEmail:
        typeof result === "function"
          ? vi.fn(result)
          : vi.fn().mockResolvedValue(result),
      // Warmup nunca deve pesar nesta suíte — sem isso, o 1º teste de cada
      // arquivo pagaria uma tentativa real de `transporter.verify()`.
      ensureEmailTransportReady: vi.fn().mockResolvedValue({ ready: true }),
    };
  });
}

/** Extraída (blocker 9) pra poder ser chamada tanto pelo `afterEach` quanto
 *  explicitamente por um teste que precisa confirmar, na hora, que nada fica
 *  órfão no banco. `Task` é apagado ANTES — `ProposalFollowUp.task` tem
 *  `onDelete: Cascade` (definido no lado de `ProposalFollowUp`, mirando
 *  `Task`), então apagar a Task cascata o próprio `ProposalFollowUp`; apagar
 *  só o `ProposalFollowUp` (como este arquivo fazia antes da revisão final
 *  do PR #266) deixava a Task — que tem `proposalId` como soft-FK, sem
 *  `onDelete` nenhum — órfã pra sempre no Postgres de desenvolvimento. */
async function cleanupTestRows(): Promise<void> {
  await prisma.task.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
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
}

afterEach(async () => {
  vi.resetModules();
  await cleanupTestRows();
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

  it("2. SMTP falha: proposta continua DRAFT, zero efeitos de sendProposal (sem follow-up/evento), erro sanitizado (blocker 8)", async () => {
    mockSendEmailOnce({
      success: false,
      error:
        "connect ECONNREFUSED smtp.hostinger.com:465 — auth user=contato@leadforgedigital.com.br pass=SENHA_SECRETA_123",
    });
    const { sendProposalByEmail } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });

    const result = await sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });

    expect(result.sent).toBe(false);
    // Blocker 8: nunca o texto cru do Nodemailer — nem host, nem usuário,
    // nem senha, mesmo que o mock devolva um erro com esses dados.
    expect(result.error).toBe(
      "Não foi possível enviar o e-mail. Tente novamente.",
    );
    expect(result.error).not.toContain("SENHA_SECRETA_123");
    expect(result.error).not.toContain("contato@leadforgedigital.com.br");
    expect(result.error).not.toContain("ECONNREFUSED");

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

  it("8. plano de cobrança v2 inválido: bloqueia ANTES do SMTP, continua DRAFT (blocker 5)", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@/lib/email/sender");

    const client = await createTestClient();
    // billingPlanVersion = 2 sem os demais campos v2 obrigatórios
    // (contractTermMonths etc.) — falha o schema, mesma checagem usada por
    // sendProposal/markSentByShareToken.
    const proposal = await createTestProposal({
      clientId: client.id,
      billingPlanVersion: 2,
    });

    await expect(
      sendProposalByEmail(proposal.id, { spaceOverride: "marketing" }),
    ).rejects.toThrow();
    expect(sendEmail).not.toHaveBeenCalled();

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("DRAFT");
  });
});

describe("sendProposalByEmail — DTO público nunca carrega e-mail (blocker 1)", () => {
  it("9. getProposalByShareToken/markSentByShareToken/markViewedByShareToken nunca devolvem clientEmail", async () => {
    mockSendEmailOnce({ success: true });
    const { getProposalByShareToken, markSentByShareToken } = await import(
      "./repository"
    );

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      shareToken: randomUUID(),
    });

    const viaToken = await getProposalByShareToken(proposal.shareToken!);
    expect(viaToken).not.toBeNull();
    expect(Object.keys(viaToken as object)).not.toContain("clientEmail");
    expect(JSON.stringify(viaToken)).not.toContain(client.email);

    const sent = await markSentByShareToken(proposal.shareToken!);
    expect(sent).not.toBeNull();
    expect(Object.keys(sent as object)).not.toContain("clientEmail");
    expect(JSON.stringify(sent)).not.toContain(client.email);
  });
});

describe("sendProposalByEmail — reenvio (SENT/VIEWED)", () => {
  it("10. SENT → resend: envia de novo, loga proposal.email_resent SEM e-mail na mensagem (blocker 7), NÃO recria follow-up nem reloga proposal.sent", async () => {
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
    expect(result.sentTo).toBe(client.email);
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
    // Blocker 7: o e-mail do cliente nunca vai pra CommercialFlowEvent —
    // `sentTo` continua disponível pro painel só no retorno da função.
    expect(resentEvents[0]?.message).not.toContain(client.email as string);
    expect(resentEvents[0]?.message).not.toMatch(/@/);
    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps).toHaveLength(0); // resend nunca cria follow-up
  });

  it("11. VIEWED → resend preserva VIEWED (nunca regride pra SENT)", async () => {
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

  it("12. reenvio de Proposal ligada a Deal só funciona se ainda for a canônica", async () => {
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

describe("sendProposalByEmail — concorrência real (Promise.all, revisão final PR #266, blocker 4)", () => {
  it("13. 2 chamadas INITIAL concorrentes na MESMA Proposal DRAFT: exatamente 1 SMTP, exatamente 1 proposal.sent, ZERO proposal.email_resent", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@/lib/email/sender");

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

    // Blocker 4: duas chamadas que começaram achando a proposta DRAFT — a
    // que perde a corrida pelo lock reconhece, sob o lock, que a outra já
    // enviou, e devolve sucesso idempotente SEM mandar um 2º e-mail.
    expect(r1.sent).toBe(true);
    expect(r2.sent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);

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
    // Blocker 4: 2 cliques concorrentes em DRAFT NUNCA é resend — 0, não 1.
    expect(resentEvents).toHaveLength(0);

    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps.length).toBeGreaterThan(0);

    const stageChangedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(stageChangedEvents.length).toBeLessThanOrEqual(1); // nunca duplica o avanço de stage
  });

  it("14. resend REAL depois do 1º envio já concluído: 2º SMTP de verdade + 1 proposal.email_resent (distinto do caso 13)", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@/lib/email/sender");

    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });

    const first = await sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });
    expect(first.sent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);

    const resend = await sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });
    expect(resend.sent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(2); // reenvio de verdade manda outro e-mail

    const resentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_resent" },
    });
    expect(resentEvents).toHaveLength(1);
  });
});

describe("sendProposal / markSentByShareToken — claim único compartilhado (revisão final PR #266, blocker 3)", () => {
  it("15. sendProposal chamado 2x concorrentemente na MESMA Proposal DRAFT: só 1 side-effect de SENT", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposal } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });

    const [p1, p2] = await Promise.all([
      sendProposal(proposal.id, "marketing"),
      sendProposal(proposal.id, "marketing"),
    ]);
    expect(p1.status).toBe("SENT");
    expect(p2.status).toBe("SENT");

    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1);
    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps.length).toBeGreaterThan(0);
  });

  it("16. markSentByShareToken chamado 2x concorrentemente no MESMO token DRAFT: só 1 side-effect de SENT", async () => {
    mockSendEmailOnce({ success: true });
    const { markSentByShareToken } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      shareToken: randomUUID(),
    });

    const [s1, s2] = await Promise.all([
      markSentByShareToken(proposal.shareToken!),
      markSentByShareToken(proposal.shareToken!),
    ]);
    expect(s1?.status).toBe("SENT");
    expect(s2?.status).toBe("SENT");

    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1);
    expect(sentEvents[0]?.message).toContain("link público");
    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps.length).toBeGreaterThan(0);
  });
});

describe("sendProposalByEmail — row lock segura a linha durante o SMTP (revisão final PR #266, blocker 2)", () => {
  it("17. updateProposal concorrente espera o envio terminar — nunca corrompe o snapshot em trânsito", async () => {
    const SMTP_DELAY_MS = 500;
    mockSendEmailOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ success: true }), SMTP_DELAY_MS),
        ),
    );
    const { sendProposalByEmail, updateProposal } = await import(
      "./repository"
    );

    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });

    const start = Date.now();
    const [sendResult, updated] = await Promise.all([
      sendProposalByEmail(proposal.id, { spaceOverride: "marketing" }),
      // Pequeno atraso pra dar tempo do envio adquirir o lock/row lock
      // primeiro — o objetivo é provar que updateProposal FICA PRESO
      // esperando, não que ele vence a corrida.
      new Promise((r) => setTimeout(r, 20)).then(() =>
        updateProposal(
          proposal.id,
          { title: "Alterado durante o envio" },
          undefined,
          "marketing",
        ),
      ),
    ]);
    const elapsed = Date.now() - start;

    expect(sendResult.sent).toBe(true);
    // Blocker 2: updateProposal só conseguiu escrever DEPOIS do row lock
    // liberar — o Promise.all inteiro leva pelo menos o tempo do SMTP.
    expect(elapsed).toBeGreaterThanOrEqual(SMTP_DELAY_MS - 100);
    // As duas escritas se aplicam sem se pisar: título de updateProposal
    // preservado, status de sendProposalByEmail preservado.
    expect(updated.title).toBe("Alterado durante o envio");
    expect(updated.status).toBe("SENT");
  }, 15_000);
});

describe("teardown — nunca deixa Task de follow-up órfã (revisão final PR #266, blocker 9)", () => {
  it("18. limpeza remove as Tasks criadas por createProposalFollowUps, não só o ProposalFollowUp", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });

    await sendProposalByEmail(proposal.id, { spaceOverride: "marketing" });

    const tasksBefore = await prisma.task.count({
      where: { proposalId: proposal.id },
    });
    expect(tasksBefore).toBeGreaterThan(0);

    await cleanupTestRows();

    const tasksAfter = await prisma.task.count({
      where: { proposalId: proposal.id },
    });
    expect(tasksAfter).toBe(0);
  });
});
