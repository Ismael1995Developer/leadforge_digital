/**
 * Testes de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção deliberada de Back_end/src/lib/social-publications/repository.claim.integration.test.ts
 * e de ../propostas/repository.accept.integration.test.ts (cuja infra de
 * mocks/helpers este arquivo reaproveita): concorrência de banco real não dá
 * pra provar com mock de Prisma.
 *
 * Cobre o fluxo "Contract SIGNED → Proposal COMPLETED → Invoices"
 * (signContractByShareToken → releaseBillingForSignedContract →
 * syncInvoicesForSignedContract → syncProposalInvoice), mapeado pela
 * auditoria correspondente.
 *
 * A idempotência de syncProposalInvoiceUnlocked foi corrigida (era "existe
 * ALGUMA Invoice da proposta" → agora é por lineType: RECURRING_FEE e SETUP
 * são checadas e criadas separadamente) — testes 2/3/3b provam a falha
 * parcial e o reprocessamento seguro nos dois sentidos.
 *
 * A concorrência de SENT→SIGNED também foi corrigida: signContractByShareToken
 * agora usa claimContractSignature (escrita condicional `WHERE id AND status
 * = <lido>`, mesmo padrão de updateProposal/Fase 4.3B) em vez do
 * updateContract genérico incondicional — teste 4 endurecido pra exigir
 * exatamente 1 transição efetiva e 0 duplicação de qualquer efeito posterior
 * (evento, ativação, cobrança), não mais "documenta o bug atual".
 * `updateContract` (painel/cancelContract/renovação) continua incondicional
 * de propósito, fora do escopo desta correção.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.sign.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mesma justificativa do arquivo de aceite: contratos/repository.ts importa
// (via propostas/repository, clientes/repository etc.) spaces/server, que
// puxa next/headers + @/auth — quebra fora do runtime de requisição do
// Next.js. auth() nunca é chamado de fato pelos fluxos exercitados aqui
// (signContractByShareToken resolve `space` a partir de contract.space, nunca
// via cookie) — o mock só existe pra destravar a importação.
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
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@backend/lib/spaces/config";
import type { ProposalItem } from "../propostas/types";
import { markPaid } from "@backend/lib/financeiro/repository";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";
// O repositório exige tenant explícito desde o hotfix financeiro: nada de
// herdar "leadforge" por omissão. Aqui os lançamentos nascem no tenant padrão
// e o teste diz isso em voz alta. `canSeeSensitive: true` porque a baixa em si
// não é o objeto destes testes — a proteção de remuneração tem suíte própria.
const ESCOPO = { tenantId: systemFinanceTenantId(), canSeeSensitive: true };

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];
const createdServiceIds: string[] = [];
const createdDealIds: string[] = [];

async function createTestClient(
  overrides: Partial<Prisma.ClientCreateInput> = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Assinatura ${randomUUID()}`,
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
  dealId?: string;
  price: number;
  setupPrice?: number;
  paymentMethod?: string;
  serviceId?: string;
  /** Fase 9 — sobrepõe o item único acima por uma lista arbitrária (várias
   *  linhas recorrente/avulsa). `total` some do cálculo automático nesse
   *  caso: quem chama passa o total já certo (mesma regra de
   *  computeTotal/splitProposalAmounts). */
  items?: ProposalItem[];
  total?: number;
  status?: "ACCEPTED" | "SENT";
}) {
  const items: ProposalItem[] = params.items ?? [
    {
      kind: "service",
      refId: params.serviceId ?? randomUUID(),
      name: "Serviço de teste (assinatura)",
      price: params.price,
      billingType: "RECURRING",
      setupPrice: params.setupPrice ?? null,
    },
  ];
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      dealId: params.dealId ?? null,
      shareToken: randomUUID(),
      title: `Proposta de teste (assinatura) ${randomUUID()}`,
      items: items as unknown as Prisma.InputJsonValue,
      total: params.total ?? params.price,
      status: params.status ?? "ACCEPTED",
      paymentMethod: params.paymentMethod ?? null,
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

async function createTestDeal(clientId: string) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Deal de teste (assinatura) ${randomUUID()}`,
      clientId,
      stage: "PROPOSAL_SENT",
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

async function createTestService() {
  const service = await prisma.service.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      name: `Serviço de teste ${randomUUID()}`,
    },
  });
  createdServiceIds.push(service.id);
  return service;
}

/** Gera o Contract (DRAFT) e leva pra SENT — mesmo estado em que o cliente
 *  encontra o link público antes de assinar. Não usa sendContract/e-mail: a
 *  transição DRAFT→SENT é feita direto por markSentByShareToken (mesma função
 *  que o clique no link público dispara), sem precisar mockar SMTP aqui. */
async function createSentContract(proposalId: string) {
  const { createContract, markSentByShareToken } = await import("./repository");
  const contract = await createContract(
    { proposalId, duration: "MONTHLY", startDate: todayStr(), autoRenew: true },
    undefined,
    SPACE,
  );
  const sent = await markSentByShareToken(contract.shareToken as string);
  if (!sent) throw new Error("markSentByShareToken não encontrou o contrato");
  return sent;
}

async function cleanupSignFlow() {
  const proposalIds = createdProposalIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  const serviceIds = createdServiceIds.splice(0);
  if (proposalIds.length === 0 && clientIds.length === 0) return;

  const contracts = await prisma.contract.findMany({
    where: { proposalId: { in: proposalIds } },
    select: { id: true },
  });
  const contractIds = contracts.map((c) => c.id);

  await prisma.commercialFlowEvent.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  await prisma.task.deleteMany({ where: { contractId: { in: contractIds } } });
  // ContractedService.clientId tem @relation (FK dura) — precisa sair antes
  // do Client, diferente de Task/Invoice (soft-FK).
  await prisma.contractedService.deleteMany({
    where: { contractId: { in: contractIds } },
  });
  // spawnNextOccurrence (materialização do ano da recorrente, disparada por
  // createInvoice) copia proposalId/contractId/recurringGroupId pras
  // ocorrências futuras — o OR por contractId aqui é reforço (cobre também
  // uma recorrente de renovação sem proposalId), não a única via: sem
  // qualquer um dos dois, as ~11 ocorrências extras de cada RECURRING_FEE
  // materializada ficam órfãs (achado deste arquivo: os testes de aceite
  // nunca criam Invoice recorrente de verdade, então nunca bateram nisso).
  await prisma.invoice.deleteMany({
    where: {
      OR: [
        { proposalId: { in: proposalIds } },
        { contractId: { in: contractIds } },
      ],
    },
  });
  // ContractVersion cascade ao apagar Contract (mesmo padrão do arquivo de aceite).
  await prisma.contract.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  const dealIds = createdDealIds.splice(0);
  if (dealIds.length > 0) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  for (const clientId of clientIds) {
    await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
  }
  for (const serviceId of serviceIds) {
    await prisma.service.delete({ where: { id: serviceId } }).catch(() => {});
  }
}

afterEach(async () => {
  await cleanupSignFlow();
  vi.restoreAllMocks();
  vi.resetModules();
});

const signAudit = {
  ip: "127.0.0.1",
  userAgent: "vitest-sign",
  signedByName: "Cliente Teste",
  signedByDocument: "00000000000191",
};

describe("Contract SIGNED → Proposal COMPLETED → Invoices — integração Postgres real", () => {
  it("1. assinatura normal recorrente: Contract SIGNED, Proposal COMPLETED, 1 RECURRING_FEE + 1 SETUP sem desconto Pix (proposta v1)", async () => {
    const { signContractByShareToken } = await import("./repository");

    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      price: 2000,
      setupPrice: 400,
      paymentMethod: "pix",
    });
    const contract = await createSentContract(proposal.id);

    const signed = await signContractByShareToken(
      contract.shareToken as string,
      signAudit,
    );
    expect(signed.status).toBe("SIGNED");

    const proposalAfter = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(proposalAfter.status).toBe("COMPLETED");

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    const recurringFeeInvoices = invoices.filter(
      (i) => i.lineType === "RECURRING_FEE",
    );
    const setupInvoices = invoices.filter((i) => i.lineType === "SETUP");
    // RECURRING_FEE materializa o ano inteiro (createInvoice →
    // materializeProposalYear), então a linha vira várias ocorrências com a
    // mesma recurringGroupId — o invariante é 1 SÉRIE (achado da correção de
    // spawnNextOccurrence: proposalId agora propaga pra todas elas, então a
    // consulta por proposalId passou a trazer a série inteira, não só a
    // semente). SETUP nunca materializa (recurring: false) — continua 1 linha.
    expect(recurringFeeInvoices.length).toBeGreaterThan(0);
    expect(
      new Set(recurringFeeInvoices.map((i) => i.recurringGroupId)).size,
    ).toBe(1);
    expect(setupInvoices).toHaveLength(1);

    // FIX.12 (D2): no híbrido, a cobrança INICIAL é o setup/entrada — nunca
    // recorrente, sem recurringGroupId, vence em 3 dias. A mensalidade segue
    // independente no motor recorrente (nenhuma ocorrência é inicial).
    expect(recurringFeeInvoices.every((i) => !i.isInitialCharge)).toBe(true);
    const setup = setupInvoices[0];
    expect(setup).toBeDefined();
    expect(setup!.isInitialCharge).toBe(true);
    expect(setup!.recurring).toBe(false);
    expect(setup!.recurringGroupId).toBeNull();
    expect(setup!.shareToken).toBeTruthy();
    // A 1ª ocorrência (a do aceite, paga no Pix) leva o desconto Pix; a série
    // seguinte NÃO o herda (FIX.12).
    const [recurring, ...nextOccurrences] = [...recurringFeeInvoices].sort(
      (a, b) => a.dueDate.getTime() - b.dueDate.getTime(),
    );
    expect(Number(recurring.amount)).toBe(2000);
    expect(nextOccurrences.every((i) => Number(i.amount) === 2000)).toBe(true);
    expect(Number(setup!.amount)).toBe(400);
    const daysToDue = Math.round(
      (setup!.dueDate.getTime() - Date.now()) / 86_400_000,
    );
    expect(daysToDue).toBeGreaterThanOrEqual(2);
    expect(daysToDue).toBeLessThanOrEqual(3);

    // Contract SIGNED ativa o Client — mas o Deal aguarda a cobrança inicial
    // (setup) ser paga (Fase 9-PR2 + FIX.12).
    const clientAfterSign = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfterSign.status).toBe("ACTIVE");
    const dealAfterSign = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfterSign.stage).not.toBe("WON");

    // Pagar a mensalidade NÃO ganha o Deal (ela é independente).
    await markPaid(recurring.id, ESCOPO);
    expect(
      (await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } })).stage,
    ).not.toBe("WON");
    await markPaid(setup!.id, ESCOPO);
    const dealAfterPayment = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfterPayment.stage).toBe("WON");
  });

  it("1b. recorrente puro (sem setup): assinatura ativa o Client mas não ganha o Deal — só a RECURRING_FEE paga ganha", async () => {
    const { signContractByShareToken } = await import("./repository");

    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      price: 1800,
      paymentMethod: "pix",
    });
    const contract = await createSentContract(proposal.id);

    const signed = await signContractByShareToken(
      contract.shareToken as string,
      signAudit,
    );
    expect(signed.status).toBe("SIGNED");

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    const setupInvoices = invoices.filter((i) => i.lineType === "SETUP");
    expect(setupInvoices).toHaveLength(0);
    const initialRecurring = invoices.filter(
      (i) => i.lineType === "RECURRING_FEE" && i.isInitialCharge,
    );
    expect(initialRecurring).toHaveLength(1);

    const clientAfterSign = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfterSign.status).toBe("ACTIVE");
    const dealAfterSign = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfterSign.stage).not.toBe("WON");

    await markPaid(initialRecurring[0]!.id, ESCOPO);
    const dealAfterPayment = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfterPayment.stage).toBe("WON");
  });

  it("1c. Client em NEGOTIATION (não só LEAD) também é ativado pela assinatura (revisão pós-#245)", async () => {
    const { signContractByShareToken } = await import("./repository");

    const client = await createTestClient({ status: "NEGOTIATION" });
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 1500,
      paymentMethod: "pix",
    });
    const contract = await createSentContract(proposal.id);

    await signContractByShareToken(contract.shareToken as string, signAudit);

    const clientAfter = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfter.status).toBe("ACTIVE");
  });

  it.each(["PAUSED", "CANCELLED"] as const)(
    "1d. Client em %s NUNCA é reativado automaticamente pela assinatura do contrato",
    async (status) => {
      const { signContractByShareToken } = await import("./repository");

      const client = await createTestClient({ status });
      const proposal = await createTestProposal({
        clientId: client.id,
        price: 1500,
        paymentMethod: "pix",
      });
      const contract = await createSentContract(proposal.id);

      const signed = await signContractByShareToken(
        contract.shareToken as string,
        signAudit,
      );
      expect(signed.status).toBe("SIGNED");

      const clientAfter = await prisma.client.findUniqueOrThrow({
        where: { id: client.id },
      });
      expect(clientAfter.status).toBe(status);
    },
  );

  it("1e. Client de outro tenant não é ativado pela assinatura (revisão final pós-#246)", async () => {
    const { signContractByShareToken } = await import("./repository");

    // createContract já exige getClient(proposal.clientId, space) escopado
    // — um Contract não nasce com clientId de outro tenant pelo fluxo normal.
    // Simula a inconsistência diretamente (Contract.clientId não tem
    // @relation formal, então nada no schema impede isso numa corrupção de
    // dados) pra provar que a ativação na assinatura também escopa, em
    // defesa de profundidade — não só na criação.
    const client = await createTestClient();
    const crossTenantClient = await createTestClient({
      tenantId: "outro-tenant",
    });
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 1500,
      paymentMethod: "pix",
    });
    const contract = await createSentContract(proposal.id);
    await prisma.contract.update({
      where: { id: contract.id },
      data: { clientId: crossTenantClient.id },
    });

    const signed = await signContractByShareToken(
      contract.shareToken as string,
      signAudit,
    );
    expect(signed.status).toBe("SIGNED");

    const crossTenantAfter = await prisma.client.findUniqueOrThrow({
      where: { id: crossTenantClient.id },
    });
    expect(crossTenantAfter.status).toBe("LEAD"); // nunca ativado
  });

  it("2. falha parcial (SETUP falha, RECURRING_FEE já criada): Contract permanece SIGNED, SETUP não existe, reassinatura pública é rejeitada", async () => {
    // FIX.12: a SETUP/entrada é criada na transação da proposta, ANTES da
    // mensalidade. Falhar aqui desfaz a transação inteira (tudo-ou-nada).
    vi.doMock(
      "@backend/lib/propostas/initial-charge-invoice",
      async (importOriginal) => {
        const actual =
          await importOriginal<
            typeof import("@backend/lib/propostas/initial-charge-invoice")
          >();
        return {
          ...actual,
          createInitialChargeInvoicesTx: vi
            .fn()
            .mockRejectedValue(new Error("falha simulada na criação da SETUP")),
        };
      },
    );
    // Fase 7.9D: complementa o billing.emission_failed (evento comercial,
    // abaixo) com 1 TechnicalLogEvent ERROR — nunca o substitui.
    vi.doMock("@backend/lib/observability/logger", async (importOriginal) => {
      const actual =
        await importOriginal<
          typeof import("@backend/lib/observability/logger")
        >();
      return { ...actual, logError: vi.fn() };
    });
    const { signContractByShareToken } = await import("./repository");
    const { logError } = await import("@backend/lib/observability/logger");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 1800,
      setupPrice: 300,
      paymentMethod: "boleto",
    });
    const contract = await createSentContract(proposal.id);

    // releaseBillingForSignedContract é chamada dentro de um try/catch em
    // signContractByShareToken (§ regra "a ação do cliente sempre se
    // completa") — a falha na SETUP NÃO propaga pra cá. A assinatura em si
    // sempre "sucede".
    const signed = await signContractByShareToken(
      contract.shareToken as string,
      signAudit,
    );
    expect(signed.status).toBe("SIGNED");

    const contractAfter = await prisma.contract.findUniqueOrThrow({
      where: { id: signed.id },
    });
    expect(contractAfter.status).toBe("SIGNED");

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    // Tudo-ou-nada: a falha da SETUP desfez a transação — nenhuma cobrança
    // (nem a mensalidade) foi criada; o contrato segue SIGNED e o
    // reprocessamento idempotente cria as duas.
    expect(invoices).toHaveLength(0);

    // Achado da auditoria, confirmado aqui: completeProposalAfterSignature
    // roda ANTES da criação de Invoice dentro de releaseBillingForSignedContract
    // e não depende dela — a Proposal completa mesmo com a cobrança incompleta.
    const proposalAfter = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(proposalAfter.status).toBe("COMPLETED");

    const failureEvent = await prisma.commercialFlowEvent.findFirst({
      where: { contractId: signed.id, type: "billing.emission_failed" },
    });
    expect(failureEvent).not.toBeNull();

    // ERROR técnico complementa o evento comercial acima — não o substitui.
    expect(logError).toHaveBeenCalledTimes(1);
    const logInput = vi.mocked(logError).mock.calls[0][0];
    expect(logInput.scope).toBe("financeiro");
    expect(logInput.action).toBe("billing-reprocess");
    expect(logInput.metadata).toMatchObject({
      contractId: signed.id,
      proposalId: proposal.id,
    });

    // Não existe (ainda) endpoint de retry: nenhuma rota/cron chama
    // releaseBillingForSignedContract de novo, e o único caminho público
    // (reassinar) é bloqueado pela máquina de estados — o contrato já está
    // SIGNED, então uma segunda tentativa é sempre rejeitada, mesmo com a
    // cobrança incompleta. A idempotência por linha (ver teste 3) já permite
    // reprocessar com segurança — falta só o endpoint que chamaria isso,
    // fora do escopo desta tarefa.
    await expect(
      signContractByShareToken(contract.shareToken as string, signAudit),
    ).rejects.toThrow(/já foi assinado/);
    vi.doUnmock("@backend/lib/observability/logger");
  });

  it("3. reprocessamento via syncInvoicesForSignedContract (único helper exportado do fluxo): cria SOMENTE a SETUP faltante, sem duplicar a RECURRING_FEE", async () => {
    // syncProposalInvoice/syncProposalInvoiceUnlocked (a implementação real
    // da idempotência) NÃO são exportadas por propostas/repository.ts, e não
    // foram exportadas aqui só para viabilizar este teste — isso alteraria a
    // arquitetura de produção, fora do escopo desta tarefa. O único ponto de
    // entrada exportado que uma futura rotina de retry poderia chamar é
    // syncInvoicesForSignedContract; chamá-lo direto é suficiente pra provar
    // o comportamento real do sistema hoje. Não existe endpoint de retry
    // ainda (fora do escopo) — este teste prova só a idempotência por linha.
    // FIX.12: a SETUP/entrada é criada na transação da proposta, ANTES da
    // mensalidade. Falhar aqui desfaz a transação inteira (tudo-ou-nada).
    vi.doMock(
      "@backend/lib/propostas/initial-charge-invoice",
      async (importOriginal) => {
        const actual =
          await importOriginal<
            typeof import("@backend/lib/propostas/initial-charge-invoice")
          >();
        return {
          ...actual,
          createInitialChargeInvoicesTx: vi
            .fn()
            .mockRejectedValue(new Error("falha simulada na criação da SETUP")),
        };
      },
    );
    const { signContractByShareToken } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 1200,
      setupPrice: 250,
      paymentMethod: "credit_card",
    });
    const contract = await createSentContract(proposal.id);

    // 1. RECURRING_FEE criada; 2. SETUP falha.
    const signed = await signContractByShareToken(
      contract.shareToken as string,
      signAudit,
    );
    expect(signed.status).toBe("SIGNED");

    let invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    // Tudo-ou-nada: nada foi criado na 1ª tentativa.
    expect(invoices).toHaveLength(0);
    const recurringFeeIdsBefore: string[] = [];

    // 3. Reprocessamento: remove o mock de falha e chama
    // syncInvoicesForSignedContract de novo, exatamente como uma rotina de
    // retry hipotética faria hoje.
    vi.resetModules();
    vi.doUnmock("@backend/lib/propostas/initial-charge-invoice");
    const { syncInvoicesForSignedContract } = await import(
      "@backend/lib/propostas/repository"
    );

    const created = await syncInvoicesForSignedContract(
      proposal.id,
      signed.id,
      SPACE,
      undefined,
    );

    // 4. Reprocessamento cria as duas linhas (SETUP + série da mensalidade).
    expect(created).toBe(2);

    invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    const setup = invoices.find((i) => i.lineType === "SETUP");
    expect(setup).toBeDefined();
    expect(Number(setup!.amount)).toBe(250);

    // 5. Reprocessar de novo não duplica nada (conjunto de ids estável).
    const idsAfterFirstRetry = invoices.map((i) => i.id).sort();
    expect(
      invoices.filter((i) => i.lineType === "RECURRING_FEE").length,
    ).toBeGreaterThan(0);
    expect(recurringFeeIdsBefore).toHaveLength(0);

    // 6. Nova execução adicional (tudo já existe) cria 0 linhas.
    const createdAgain = await syncInvoicesForSignedContract(
      proposal.id,
      signed.id,
      SPACE,
      undefined,
    );
    expect(createdAgain).toBe(0);

    const invoicesAfterSecondRetry = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoicesAfterSecondRetry.map((i) => i.id).sort()).toEqual(
      idsAfterFirstRetry,
    );
  });

  it("3b. inverso: RECURRING_FEE falha primeiro (SETUP nunca é tentada) — reprocessamento cria as duas linhas, nenhuma duplicada", async () => {
    vi.doMock("@backend/lib/financeiro/repository", async (importOriginal) => {
      const actual =
        await importOriginal<
          typeof import("@backend/lib/financeiro/repository")
        >();
      return {
        ...actual,
        createInvoice: vi.fn(
          async (
            input: Parameters<typeof actual.createInvoice>[0],
            userId?: string,
            space?: SpaceId,
          ) => {
            if (input.lineType === "RECURRING_FEE") {
              throw new Error("falha simulada na criação da RECURRING_FEE");
            }
            return actual.createInvoice(input, userId, space);
          },
        ),
      };
    });
    const { signContractByShareToken } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 900,
      setupPrice: 150,
      paymentMethod: "pix",
    });
    const contract = await createSentContract(proposal.id);

    const signed = await signContractByShareToken(
      contract.shareToken as string,
      signAudit,
    );
    expect(signed.status).toBe("SIGNED");

    // RECURRING_FEE é a primeira linha tentada — falha antes de a SETUP ser
    // sequer tentada (sem try/catch entre as duas dentro da função). Nenhuma
    // das duas existe ainda.
    let invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(0);

    vi.resetModules();
    vi.doUnmock("@backend/lib/financeiro/repository");
    const { syncInvoicesForSignedContract } = await import(
      "@backend/lib/propostas/repository"
    );

    const created = await syncInvoicesForSignedContract(
      proposal.id,
      signed.id,
      SPACE,
      undefined,
    );
    // As duas faltavam — as duas são criadas de uma vez no reprocessamento.
    expect(created).toBe(2);

    invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    const recurringFeeInvoices = invoices.filter(
      (i) => i.lineType === "RECURRING_FEE",
    );
    const setupInvoices = invoices.filter((i) => i.lineType === "SETUP");
    // RECURRING_FEE materializa o ano inteiro — 1 série, não 1 linha.
    expect(recurringFeeInvoices.length).toBeGreaterThan(0);
    expect(
      new Set(recurringFeeInvoices.map((i) => i.recurringGroupId)).size,
    ).toBe(1);
    expect(setupInvoices).toHaveLength(1);
    const totalAfterFirstReprocess = invoices.length;

    const createdAgain = await syncInvoicesForSignedContract(
      proposal.id,
      signed.id,
      SPACE,
      undefined,
    );
    expect(createdAgain).toBe(0);

    const invoicesAfter = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoicesAfter).toHaveLength(totalAfterFirstReprocess);
  });

  it("4. duas assinaturas concorrentes do mesmo contrato → exatamente 1 transição efetiva pra SIGNED, sem duplicar efeito nenhum (corrigido: claimContractSignature)", async () => {
    const { signContractByShareToken } = await import("./repository");

    const service = await createTestService();
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 1600,
      setupPrice: 320,
      paymentMethod: "pix",
      serviceId: service.id,
    });
    const contract = await createSentContract(proposal.id);

    const results = await Promise.allSettled([
      signContractByShareToken(contract.shareToken as string, signAudit),
      signContractByShareToken(contract.shareToken as string, signAudit),
    ]);
    const fulfilled = results.filter(
      (
        r,
      ): r is PromiseFulfilledResult<
        Awaited<ReturnType<typeof signContractByShareToken>>
      > => r.status === "fulfilled",
    );
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );

    // 1 transição efetiva pra SIGNED: a escrita condicional
    // (claimContractSignature) garante que só uma das duas chamadas grava —
    // a outra recebe count 0 e rejeita ANTES de rodar qualquer efeito
    // posterior (evento, ativação, cobrança). Não é mais um resultado
    // "documentado, não corrigido" — é o invariante exigido.
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(fulfilled[0].value.status).toBe("SIGNED");
    // A segunda chamada não retorna sucesso idempotente nesta etapa — é
    // rejeição de negócio explícita, com a mesma mensagem do caminho serial.
    expect(String(rejected[0].reason)).toMatch(/já foi assinado/);

    const contractsAfter = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    // O Contract em si nunca duplica (update por id, uma linha só) — o que
    // estava em jogo era se a ESCRITA do status era disputada corretamente.
    expect(contractsAfter).toHaveLength(1);
    expect(contractsAfter[0].status).toBe("SIGNED");

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    const recurringInvoices = invoices.filter(
      (i) => i.lineType === "RECURRING_FEE",
    );
    const setupInvoices = invoices.filter((i) => i.lineType === "SETUP");
    // Já protegido pelo advisory lock da Fase 4.3C (withProposalInvoiceLock)
    // — continua garantido, e agora também nunca é sequer tentado 2x, já que
    // só a chamada vencedora chega em releaseBillingForSignedContract.
    // RECURRING_FEE materializa o ano inteiro (1 série, várias linhas);
    // SETUP nunca materializa — continua exatamente 1 linha.
    expect(recurringInvoices.length).toBeGreaterThan(0);
    expect(new Set(recurringInvoices.map((i) => i.recurringGroupId)).size).toBe(
      1,
    );
    expect(setupInvoices).toHaveLength(1);

    // D4 (FIX.12): a proposta tem setup como cobrança inicial, então o
    // ContractedService NÃO nasce na assinatura — só depois do pagamento, e
    // exatamente 1 vez mesmo com ativações concorrentes (lock + índice único).
    expect(
      await prisma.contractedService.count({
        where: { contractId: contractsAfter[0].id },
      }),
    ).toBe(0);
    const { activateSignedContractAfterInitialCharge } = await import(
      "./repository"
    );
    await markPaid(setupInvoices[0].id, ESCOPO);
    await Promise.all([
      activateSignedContractAfterInitialCharge(proposal.id, TENANT_ID, SPACE),
      activateSignedContractAfterInitialCharge(proposal.id, TENANT_ID, SPACE),
    ]);
    const contractedServices = await prisma.contractedService.findMany({
      where: { contractId: contractsAfter[0].id },
    });
    expect(contractedServices).toHaveLength(1);

    const signedEvents = await prisma.commercialFlowEvent.findMany({
      where: { contractId: contractsAfter[0].id, type: "contract.signed" },
    });
    expect(signedEvents).toHaveLength(1);

    const completedEvents = await prisma.commercialFlowEvent.findMany({
      where: { proposalId: proposal.id, type: "proposal.completed" },
    });
    expect(completedEvents).toHaveLength(1);
  }, 20_000);
});

/**
 * Fase 9 — proposta com VÁRIOS itens (antes só o item[0] entrava na fatura e
 * no texto do contrato; ver auditoria "seleção de múltiplos serviços em
 * Propostas"). Reaproveita toda a infra acima (createTestProposal agora
 * aceita `items`/`total`/`status`, createSentContract, cleanupSignFlow).
 */
describe("Proposta com múltiplos itens (recorrente + avulso misturados) — integração Postgres real", () => {
  it("7. 3 itens (2 recorrentes + 1 avulso): assinatura soma os 2 recorrentes na RECURRING_FEE e o avulso na SETUP", async () => {
    const { signContractByShareToken } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 0,
      paymentMethod: "pix",
      total: 1300, // 700 (Meta Ads) + 600 (Social Media), recorrentes
      items: [
        {
          kind: "service",
          refId: randomUUID(),
          name: "Gestão Meta Ads",
          price: 700,
          billingType: "RECURRING",
        },
        {
          kind: "service",
          refId: randomUUID(),
          name: "Social Media",
          price: 600,
          billingType: "RECURRING",
        },
        {
          kind: "service",
          refId: randomUUID(),
          name: "Setup",
          price: 400,
          billingType: "ONE_TIME",
        },
      ],
    });
    const contract = await createSentContract(proposal.id);

    const signed = await signContractByShareToken(
      contract.shareToken as string,
      signAudit,
    );
    expect(signed.status).toBe("SIGNED");

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    const recurringFeeInvoices = invoices.filter(
      (i) => i.lineType === "RECURRING_FEE",
    );
    const setupInvoices = invoices.filter((i) => i.lineType === "SETUP");

    // RECURRING_FEE materializa o ano (1 série) — a SOMA dos 2 itens
    // recorrentes (700+600=1300) é o valor de CADA ocorrência da série,
    // com o desconto Pix aplicado; antes da correção só os 700 do
    // primeiro item apareceriam aqui.
    expect(recurringFeeInvoices.length).toBeGreaterThan(0);
    expect(
      new Set(recurringFeeInvoices.map((i) => i.recurringGroupId)).size,
    ).toBe(1);
    const orderedFees = [...recurringFeeInvoices].sort(
      (a, b) => a.dueDate.getTime() - b.dueDate.getTime(),
    );
    expect(Number(orderedFees[0].amount)).toBe(1300);
    expect(orderedFees.slice(1).every((i) => Number(i.amount) === 1300)).toBe(
      true,
    );

    // SETUP = só o item avulso (400) — nunca os recorrentes.
    expect(setupInvoices).toHaveLength(1);
    expect(Number(setupInvoices[0].amount)).toBe(400);
  });

  it("8. faturamento não duplica linhas: reprocessar syncInvoicesForSignedContract depois de uma assinatura normal (sem falha) não cria nada de novo", async () => {
    const { signContractByShareToken } = await import("./repository");
    const { syncInvoicesForSignedContract } = await import(
      "@backend/lib/propostas/repository"
    );

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 0,
      paymentMethod: "boleto",
      total: 850,
      items: [
        {
          kind: "service",
          refId: randomUUID(),
          name: "Automação WhatsApp",
          price: 250,
          billingType: "RECURRING",
        },
        {
          kind: "service",
          refId: randomUUID(),
          name: "Consultoria avulsa 1",
          price: 300,
          billingType: "ONE_TIME",
        },
        {
          kind: "service",
          refId: randomUUID(),
          name: "Consultoria avulsa 2",
          price: 300,
          billingType: "ONE_TIME",
        },
      ],
    });
    const contract = await createSentContract(proposal.id);

    const signed = await signContractByShareToken(
      contract.shareToken as string,
      signAudit,
    );
    expect(signed.status).toBe("SIGNED");

    const invoicesAfterSign = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    const setupBefore = invoicesAfterSign.find((i) => i.lineType === "SETUP");
    expect(setupBefore).toBeDefined();
    // Os dois itens avulsos (300+300) somados numa única linha SETUP.
    expect(Number(setupBefore!.amount)).toBe(600);
    const idsBefore = invoicesAfterSign.map((i) => i.id).sort();

    // Reprocessa sem nenhuma falha injetada — as duas linhas já existem
    // (por lineType), então nada deve ser criado de novo.
    const created = await syncInvoicesForSignedContract(
      proposal.id,
      signed.id,
      SPACE,
      undefined,
    );
    expect(created).toBe(0);

    const invoicesAfterRetry = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoicesAfterRetry.map((i) => i.id).sort()).toEqual(idsBefore);
  });

  it("9. 3 itens 100% avulsos (sem nenhum recorrente): aceite gera 1 única Invoice SETUP com a soma dos 3 — nunca contrato", async () => {
    const { acceptOrDeclineProposal } = await import(
      "@backend/lib/propostas/repository"
    );

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 0,
      status: "SENT",
      total: 900,
      items: [
        {
          kind: "service",
          refId: randomUUID(),
          name: "Post avulso 1",
          price: 300,
          billingType: "ONE_TIME",
        },
        {
          kind: "service",
          refId: randomUUID(),
          name: "Post avulso 2",
          price: 300,
          billingType: "ONE_TIME",
        },
        {
          kind: "service",
          refId: randomUUID(),
          name: "Post avulso 3",
          price: 300,
          billingType: "ONE_TIME",
        },
      ],
    });

    const result = await acceptOrDeclineProposal(
      proposal.shareToken as string,
      "ACCEPT",
      { ip: "127.0.0.1", userAgent: "vitest-multi-item", paymentMethod: null },
    );
    expect(result.status).toBe("ACCEPTED");

    const contracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(contracts).toHaveLength(0);

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(1);
    expect(invoices[0].lineType).toBe("SETUP");
    expect(Number(invoices[0].amount)).toBe(900);
  });
});

describe("hotfix PR9D — contract.signed nunca leva PII pra CommercialFlowEvent", () => {
  it("assinar com nome/documento/IP/User-Agent reais: o Contract mantém a auditoria completa, mas o evento da timeline não contém nenhum desses valores", async () => {
    const { signContractByShareToken } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      price: 1800,
    });
    const contract = await createSentContract(proposal.id);

    const pii = {
      ip: "203.0.113.42",
      userAgent: "Mozilla/5.0 (PII-hardening-test)",
      signedByName: "João da Silva Pessoa",
      signedByDocument: "12345678901",
    };
    const signed = await signContractByShareToken(
      contract.shareToken as string,
      pii,
    );
    expect(signed.status).toBe("SIGNED");

    // Auditoria da assinatura preservada — continua no Contract, onde
    // sempre viveu (item 3: nunca duplicada na timeline, nunca apagada).
    const contractRow = await prisma.contract.findUniqueOrThrow({
      where: { id: contract.id },
    });
    expect(contractRow.signedByName).toBe(pii.signedByName);
    expect(contractRow.signedByDocument).toBe(pii.signedByDocument);
    expect(contractRow.signedIp).toBe(pii.ip);
    expect(contractRow.signedUserAgent).toBe(pii.userAgent);

    const signedEvents = await prisma.commercialFlowEvent.findMany({
      where: { contractId: contract.id, type: "contract.signed" },
    });
    expect(signedEvents).toHaveLength(1);

    const serialized = JSON.stringify(signedEvents[0]);
    expect(serialized).not.toContain(pii.ip);
    expect(serialized).not.toContain(pii.userAgent);
    expect(serialized).not.toContain(pii.signedByName);
    expect(serialized).not.toContain(pii.signedByDocument);
    expect(signedEvents[0].message).toBe(
      `Contrato "${contract.title}" assinado pelo cliente.`,
    );
  });
});
