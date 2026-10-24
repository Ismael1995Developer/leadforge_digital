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
  opts: { warmupDelayMs?: number } = {},
) {
  vi.doMock("@backend/lib/email/sender", async (importOriginal) => {
    const actual =
      await importOriginal<typeof import("@backend/lib/email/sender")>();
    return {
      ...actual,
      sendEmail:
        typeof result === "function"
          ? vi.fn(result)
          : vi.fn().mockResolvedValue(result),
      // Warmup nunca deve pesar nesta suíte por padrão — sem isso, o 1º
      // teste de cada arquivo pagaria uma tentativa real de
      // `transporter.verify()`. `warmupDelayMs` (revisão final PR #267)
      // simula de propósito a janela em que outro canal sem e-mail
      // (`sendProposal`/`markSentByShareToken`) pode vencer a corrida
      // ENQUANTO `sendProposalByEmail` ainda está aquecendo o transporter,
      // antes de sequer abrir sua própria transação.
      ensureEmailTransportReady: vi.fn(async () => {
        if (opts.warmupDelayMs) {
          await new Promise((resolve) =>
            setTimeout(resolve, opts.warmupDelayMs),
          );
        }
        return { ready: true };
      }),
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
    const { sendEmail } = await import("@backend/lib/email/sender");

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
    const emailSentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_sent" },
    });
    expect(emailSentEvents).toHaveLength(1);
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
    const { sendEmail } = await import("@backend/lib/email/sender");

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
    const { sendEmail } = await import("@backend/lib/email/sender");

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
      const { sendEmail } = await import("@backend/lib/email/sender");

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
    const { sendEmail } = await import("@backend/lib/email/sender");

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
    const { sendEmail } = await import("@backend/lib/email/sender");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    // Simula follow-ups/evento já criados no 1º envio (não deveria ganhar
    // mais nenhum) — e o marcador `proposal.email_sent` (revisão final PR
    // #267): SEM ele, esta Proposal SENT seria tratada como
    // `first_send_late` (status veio de outro canal, nunca teve e-mail),
    // não como um reenvio de verdade.
    await prisma.commercialFlowEvent.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "proposal.sent",
        message: "Proposta enviada (1º envio simulado).",
        proposalId: proposal.id,
      },
    });
    await prisma.commercialFlowEvent.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "proposal.email_sent",
        message: "1º e-mail confirmado (simulado).",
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
    const emailSentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_sent" },
    });
    expect(emailSentEvents).toHaveLength(1); // resend nunca duplica o marcador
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
    // Marcador de 1º e-mail já existente (revisão final PR #267) — sem
    // isso, esta VIEWED sem `proposal.email_sent` seria classificada como
    // `first_send_late` (nunca teve e-mail antes), não como reenvio.
    await prisma.commercialFlowEvent.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "proposal.email_sent",
        message: "1º e-mail confirmado (simulado).",
        proposalId: proposal.id,
      },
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
    const { sendEmail } = await import("@backend/lib/email/sender");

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

describe("sendProposalByEmail — compatibilidade com Proposals legadas (hotfix final PR 7, item 1)", () => {
  it("Legacy SENT: Proposal já SENT SEM proposal.email_sent (de antes do marcador existir) — clicar reenviar manda o e-mail de verdade com template de reenvio, não trata como 1º envio", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@backend/lib/email/sender");

    const client = await createTestClient();
    // De propósito SEM seed de `proposal.email_sent` — simula uma Proposal
    // que já estava SENT antes deste marcador ter passado a existir no
    // sistema. A ausência dele NUNCA pode ser lida como "nunca recebeu
    // e-mail" pra uma Proposal que já não é mais DRAFT desde ANTES desta
    // chamada.
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });

    const result = await sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });

    expect(result.sent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    // Template de REENVIO, nunca de 1º envio, pra uma ação explícita de
    // reenvio numa Proposal que já estava SENT antes desta chamada.
    const sentCall = (sendEmail as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(sentCall.subject.toLowerCase()).toContain("reenvio");

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT"); // nunca "promovido" de novo

    const resentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_resent" },
    });
    expect(resentEvents).toHaveLength(1);
    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(0); // não repete a transição/efeitos

    // Baseline estabelecida DEPOIS do sucesso, só pra decisões futuras —
    // nunca reclassificou ESTA chamada (que já foi decidida como resend
    // pela intenção explícita, não pelo marcador).
    const emailSentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_sent" },
    });
    expect(emailSentEvents).toHaveLength(1);
  });

  it("Legacy VIEWED: mesma regra — reenvio de verdade mesmo sem proposal.email_sent prévio, preserva VIEWED", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@backend/lib/email/sender");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "VIEWED",
    });

    const result = await sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });

    expect(result.sent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sentCall = (sendEmail as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(sentCall.subject.toLowerCase()).toContain("reenvio");

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("VIEWED"); // nunca regride pra SENT

    const resentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_resent" },
    });
    expect(resentEvents).toHaveLength(1);
    const emailSentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_sent" },
    });
    expect(emailSentEvents).toHaveLength(1);
  });

  it("Legacy com marcador JÁ existente: reenvio não duplica o marcador (baseline gravada só uma vez)", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
    });
    await prisma.commercialFlowEvent.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "proposal.email_sent",
        message: "1º e-mail confirmado (simulado).",
        proposalId: proposal.id,
      },
    });

    await sendProposalByEmail(proposal.id, { spaceOverride: "marketing" });

    const emailSentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_sent" },
    });
    expect(emailSentEvents).toHaveLength(1); // não duplicou o marcador já existente
  });
});

describe("sendProposalByEmail — concorrência real (Promise.all, revisão final PR #266, blocker 4)", () => {
  it("13. 2 chamadas INITIAL concorrentes na MESMA Proposal DRAFT: exatamente 1 SMTP, exatamente 1 proposal.sent, ZERO proposal.email_resent", async () => {
    mockSendEmailOnce({ success: true });
    const { sendProposalByEmail } = await import("./repository");
    const { sendEmail } = await import("@backend/lib/email/sender");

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

    const emailSentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_sent" },
    });
    expect(emailSentEvents).toHaveLength(1); // marcador transacional único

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
    const { sendEmail } = await import("@backend/lib/email/sender");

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

    const emailSentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_sent" },
    });
    expect(emailSentEvents).toHaveLength(1); // resend nunca cria um 2º marcador
  });
});

describe("sendProposalByEmail — send não-email concorrente (revisão final PR #267, blocker 'diferenciar email de send não-email')", () => {
  it("A. DRAFT: sendProposal vence a corrida DURANTE o warmup do e-mail — a chamada de e-mail AINDA manda exatamente 1 SMTP (não é 'já enviado')", async () => {
    const WARMUP_DELAY_MS = 300;
    mockSendEmailOnce({ success: true }, { warmupDelayMs: WARMUP_DELAY_MS });
    const { sendProposalByEmail, sendProposal } = await import("./repository");
    const { sendEmail } = await import("@backend/lib/email/sender");

    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });

    const [emailResult] = await Promise.all([
      sendProposalByEmail(proposal.id, { spaceOverride: "marketing" }),
      // Dá tempo do sendProposalByEmail estar preso no warmup (lento de
      // propósito) ANTES do sendProposal concorrente — sem nenhum canal de
      // e-mail — vencer sozinho e virar SENT.
      new Promise((r) => setTimeout(r, 30)).then(() =>
        sendProposal(proposal.id, "marketing"),
      ),
    ]);

    expect(emailResult.sent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1); // o e-mail realmente saiu

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT");

    const emailSentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_sent" },
    });
    expect(emailSentEvents).toHaveLength(1);
    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1); // do sendProposal, não duplicado
    const resentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_resent" },
    });
    expect(resentEvents).toHaveLength(0); // não é reenvio — é o 1º e único e-mail
  });

  it("B. DRAFT: markSentByShareToken vence a corrida DURANTE o warmup do e-mail — mesma regra do caso A", async () => {
    const WARMUP_DELAY_MS = 300;
    mockSendEmailOnce({ success: true }, { warmupDelayMs: WARMUP_DELAY_MS });
    const { sendProposalByEmail, markSentByShareToken } = await import(
      "./repository"
    );
    const { sendEmail } = await import("@backend/lib/email/sender");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      shareToken: randomUUID(),
    });

    const [emailResult] = await Promise.all([
      sendProposalByEmail(proposal.id, { spaceOverride: "marketing" }),
      new Promise((r) => setTimeout(r, 30)).then(() =>
        markSentByShareToken(proposal.shareToken!),
      ),
    ]);

    expect(emailResult.sent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT");

    const emailSentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_sent" },
    });
    expect(emailSentEvents).toHaveLength(1);
    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1);
    expect(sentEvents[0]?.message).toContain("link público");
    const resentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_resent" },
    });
    expect(resentEvents).toHaveLength(0);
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

  it("16. markSentByShareToken chamado 2x concorrentemente no MESMO token DRAFT (lock não-bloqueante): nunca duplica o side-effect de SENT", async () => {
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
    // Revisão final PR #267 (P2): lock NÃO-bloqueante — o perdedor da
    // corrida pode devolver `null` (lock ocupado, sem esperar) OU já
    // enxergar o estado pós-commit do vencedor (lock livre de novo,
    // proposta já SENT); ambos são corretos. O que nunca pode acontecer é
    // duplicar o side-effect.
    for (const s of [s1, s2]) {
      if (s !== null) expect(s.status).toBe("SENT");
    }
    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT");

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

describe("timeouts do lock compartilhado (revisão final PR #267, P2)", () => {
  it("E. sendProposal não estoura o timeout da própria transação enquanto espera um envio por e-mail em andamento", async () => {
    const SMTP_DELAY_MS = 800;
    mockSendEmailOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ success: true }), SMTP_DELAY_MS),
        ),
    );
    const { sendProposalByEmail, sendProposal } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({ clientId: client.id });

    const [emailResult, sendResult] = await Promise.all([
      sendProposalByEmail(proposal.id, { spaceOverride: "marketing" }),
      new Promise((r) => setTimeout(r, 20)).then(() =>
        sendProposal(proposal.id, "marketing"),
      ),
    ]);

    // Antes desta revisão o teto de `sendProposal` era 15s fixos — hoje
    // deriva de SEND_PROPOSAL_EMAIL_LOCK_TIMEOUT_MS com folga
    // (PROPOSAL_SEND_LOCK_WAIT_TIMEOUT_MS), então esperar um envio real não
    // aciona um timeout "legítimo" por má calibragem. Uma espera de 40s+ de
    // verdade é impraticável de testar numa suíte rápida — esta prova a
    // sobrevivência funcional sob espera; o valor do teto em si é revisado
    // por leitura de código (ver constante).
    expect(emailResult.sent).toBe(true);
    expect(sendResult.status).toBe("SENT");

    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1); // nunca duplicado mesmo com a espera
  }, 15_000);

  it("E2. markSentByShareToken não trava a página pública quando o lock está ocupado por um envio em andamento", async () => {
    const SMTP_DELAY_MS = 1000;
    mockSendEmailOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ success: true }), SMTP_DELAY_MS),
        ),
    );
    const { sendProposalByEmail, markSentByShareToken } = await import(
      "./repository"
    );

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      shareToken: randomUUID(),
    });

    const emailPromise = sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });
    // Dá tempo do envio já estar DENTRO da transação (lock adquirido) e no
    // meio do SMTP lento antes de tentar o link público.
    await new Promise((r) => setTimeout(r, 50));

    const start = Date.now();
    const viaLink = await markSentByShareToken(proposal.shareToken!);
    const elapsed = Date.now() - start;

    // Não-bloqueante: nunca espera o envio por e-mail terminar.
    expect(elapsed).toBeLessThan(SMTP_DELAY_MS - 200);
    expect(viaLink).toBeNull();

    const emailResult = await emailPromise;
    expect(emailResult.sent).toBe(true);

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT");
    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1); // não duplicado pelo markSentByShareToken
  }, 15_000);
});

describe("markSentByShareTokenDetailed — link público não pode depender de F5 (hotfix final PR 7, item 2/3)", () => {
  it("5. link público aberto DURANTE um envio por e-mail em andamento: 1ª tentativa devolve 'busy' (não confundido com 'não encontrada'), e uma tentativa POSTERIOR (após o lock liberar) já observa o estado final SENT sem esperar", async () => {
    const SMTP_DELAY_MS = 500;
    mockSendEmailOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ success: true }), SMTP_DELAY_MS),
        ),
    );
    const { sendProposalByEmail, markSentByShareTokenDetailed } = await import(
      "./repository"
    );

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      shareToken: randomUUID(),
    });

    const emailPromise = sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });
    // Dá tempo do envio já estar DENTRO da transação (lock adquirido) e no
    // meio do SMTP lento.
    await new Promise((r) => setTimeout(r, 50));

    const start = Date.now();
    const firstTry = await markSentByShareTokenDetailed(proposal.shareToken!);
    const elapsed = Date.now() - start;

    // "Busy" nunca é confundido com "not_applicable" (item 3) — e nunca
    // espera o envio terminar (item 2): a página pública responde na hora.
    expect(firstTry.kind).toBe("busy");
    expect(elapsed).toBeLessThan(SMTP_DELAY_MS - 200);

    const emailResult = await emailPromise;
    expect(emailResult.sent).toBe(true);

    // Simula o "refresh automático" (ProposalPreparing → router.refresh() →
    // a página relê `getProposalByShareToken` do zero): depois do lock
    // liberar, o estado já reflete SENT direto — a página real só chama
    // `markSentByShareTokenDetailed` de novo quando `status === "DRAFT"`
    // (ver `page.tsx`), então uma vez SENT ela nem tenta de novo.
    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT");
  });

  it("6. SMTP falha enquanto o link público está aberto: depois do lock liberar, o link público AINDA consegue fazer DRAFT→SENT sozinho, sem 500", async () => {
    const SMTP_DELAY_MS = 300;
    mockSendEmailOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () => resolve({ success: false, error: "SMTP indisponível" }),
            SMTP_DELAY_MS,
          ),
        ),
    );
    const { sendProposalByEmail, markSentByShareTokenDetailed } = await import(
      "./repository"
    );

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      shareToken: randomUUID(),
    });

    const emailPromise = sendProposalByEmail(proposal.id, {
      spaceOverride: "marketing",
    });
    await new Promise((r) => setTimeout(r, 30));

    const busyTry = await markSentByShareTokenDetailed(proposal.shareToken!);
    expect(busyTry.kind).toBe("busy");

    const emailResult = await emailPromise;
    expect(emailResult.sent).toBe(false); // SMTP falhou, sem lançar/500

    // Continua DRAFT — o link público consegue, sozinho, terminar o
    // trabalho que o e-mail não conseguiu.
    const stillDraft = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(stillDraft.status).toBe("DRAFT");

    const afterFailure = await markSentByShareTokenDetailed(
      proposal.shareToken!,
    );
    expect(afterFailure.kind).toBe("transitioned");
    if (afterFailure.kind === "transitioned") {
      expect(afterFailure.proposal.status).toBe("SENT");
    }

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT");
  });
});

describe("markSentByShareTokenDetailed — preservar o resultado do claim (hotfix final PR 7, 'preservar resultado do claim SENT')", () => {
  it("7. corrida determinística: um writer equivalente a updateProposal({status:'SENT'}) vence o claim ANTES do markSentByShareTokenDetailed — outcome.kind === 'current', ZERO efeitos desta chamada", async () => {
    const { markSentByShareTokenDetailed } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      shareToken: randomUUID(),
    });

    // "Writer" que segura um row lock real na linha (mesmo efeito de
    // `updateProposal({status:"SENT"})` fazer seu próprio UPDATE) —
    // controlado pelo teste pra criar a corrida de forma DETERMINÍSTICA
    // (nunca via timing/sleep): o writer já tomou o lock da linha ANTES de
    // `markSentByShareTokenDetailed` sequer começar, e só o libera quando o
    // teste manda.
    let releaseWriter!: () => void;
    const writerCanCommit = new Promise<void>((resolve) => {
      releaseWriter = resolve;
    });
    let writerHasLocked!: () => void;
    const writerLocked = new Promise<void>((resolve) => {
      writerHasLocked = resolve;
    });

    const writerPromise = prisma.$transaction(async (tx) => {
      await tx.proposal.update({
        where: { id: proposal.id },
        data: { status: "SENT" },
      });
      writerHasLocked();
      await writerCanCommit; // segura a transação aberta até o teste liberar
    });

    await writerLocked;

    // `markSentByShareTokenDetailed` lê `status: "DRAFT"` (leituras normais
    // nunca veem o UPDATE ainda não commitado do writer, por MVCC) — mas o
    // próprio `claimProposalSent` (um UPDATE de verdade) fica PRESO
    // esperando o row lock do writer.
    const detailedPromise = markSentByShareTokenDetailed(proposal.shareToken!);

    // Folga generosa pra garantir que markSentByShareTokenDetailed já
    // executou suas leituras (status ainda DRAFT) e está com o claim
    // bloqueado esperando o writer — não afeta o determinismo do
    // resultado (Postgres serializa corretamente o UPDATE bloqueado
    // independente de quando o writer commita), só evita que o writer
    // libere ANTES da chamada nem ter começado.
    await new Promise((r) => setTimeout(r, 50));
    releaseWriter();
    await writerPromise;

    const outcome = await detailedPromise;

    // Nunca assume que o estado final SENT prova que ESTA chamada causou
    // a transição — o writer venceu o claim, então o resultado é `current`.
    expect(outcome.kind).toBe("current");
    if (outcome.kind === "current") {
      expect(outcome.proposal.status).toBe("SENT");
    }

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT");

    // ZERO efeitos colaterais desta chamada — nem evento, nem follow-up,
    // nem (portanto) nenhuma unique constraint violation por duplicidade.
    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(0);
    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps).toHaveLength(0);
  });

  it("8. corrida real (Promise.all) com o updateProposal de verdade: nunca duplica efeitos nem quebra, qualquer que seja o vencedor", async () => {
    const { markSentByShareTokenDetailed, updateProposal } = await import(
      "./repository"
    );

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      shareToken: randomUUID(),
    });

    // Qualquer um dos dois pode vencer — o perdedor recua educadamente
    // (`current`, ou `updateProposal` rejeitando com o erro de conflito já
    // existente, `Promise.allSettled` tolera isso). O invariante que
    // importa é o estado final, nunca qual dos dois "ganhou".
    await Promise.allSettled([
      markSentByShareTokenDetailed(proposal.shareToken!),
      updateProposal(proposal.id, { status: "SENT" }, undefined, "marketing"),
    ]);

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("SENT");

    const sentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.sent" },
    });
    expect(sentEvents).toHaveLength(1); // nunca duplicado, seja quem for o vencedor
    const followUps = await prisma.proposalFollowUp.findMany({
      where: { proposalId: proposal.id },
    });
    expect(followUps.length).toBeGreaterThan(0);
  });
});

describe("markViewedByShareToken durante um reenvio (revisão final PR #267, item 4)", () => {
  it("F. link público aberto no meio de um resend por e-mail lento: sem erro/deadlock, termina VIEWED, resend manda exatamente 1 e-mail", async () => {
    const SMTP_DELAY_MS = 500;
    mockSendEmailOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ success: true }), SMTP_DELAY_MS),
        ),
    );
    const { sendProposalByEmail, markViewedByShareToken } = await import(
      "./repository"
    );

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      status: "SENT",
      shareToken: randomUUID(),
    });
    // Marcador de 1º e-mail já existente — este envio concorrente é um
    // reenvio de verdade, não um `first_send_late`.
    await prisma.commercialFlowEvent.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "proposal.email_sent",
        message: "1º e-mail confirmado (simulado).",
        proposalId: proposal.id,
      },
    });

    const start = Date.now();
    const [emailResult, viewed] = await Promise.all([
      sendProposalByEmail(proposal.id, { spaceOverride: "marketing" }),
      new Promise((r) => setTimeout(r, 20)).then(() =>
        markViewedByShareToken(proposal.shareToken!),
      ),
    ]);
    const elapsed = Date.now() - start;

    expect(emailResult.sent).toBe(true);
    // Documentado (item 4): `markViewedByShareToken` faz um UPDATE comum na
    // MESMA linha travada pelo row lock do reenvio — espera o reenvio
    // terminar em vez de errar ou fazer deadlock. O Promise.all inteiro
    // leva pelo menos o tempo do SMTP.
    expect(elapsed).toBeGreaterThanOrEqual(SMTP_DELAY_MS - 100);
    expect(viewed?.status).toBe("VIEWED");

    const reloaded = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(reloaded.status).toBe("VIEWED"); // não regride nem perde o VIEWED

    const resentEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.email_resent" },
    });
    expect(resentEvents).toHaveLength(1); // resend manda exatamente 1 e-mail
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
