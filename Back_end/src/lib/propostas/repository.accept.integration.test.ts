/**
 * Testes de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção deliberada de
 * Back_end/src/lib/social-publications/repository.claim.integration.test.ts:
 * concorrência de banco real não dá pra provar com mock.
 *
 * Cobre o fluxo crítico "Proposal ACCEPTED → cobrança/contrato" (aceite
 * avulso, aceite recorrente, corrida de aceites concorrentes, falha parcial
 * na criação da fatura) DEPOIS da correção da Fase 4.3B/4.3C:
 *
 * - updateProposal faz a escrita do status por update CONDICIONAL
 *   (WHERE id AND status = <lido>) quando `input.status` muda — só uma
 *   chamada concorrente "vence" a corrida; a outra recebe count 0 e nunca
 *   chega a rodar o bloco de efeitos colaterais (fatura/contrato) de novo.
 * - acceptOrDeclineProposal completa, em retry, a fatura avulsa que ficou
 *   faltando por falha anterior — sem reprocessar o que já rodou.
 *
 * Antes da correção estes mesmos testes documentavam os dois bugs (fatura e
 * contrato podendo duplicar sob concorrência, retry bloqueado por
 * canTransition). Ver histórico do arquivo / auditoria correspondente.
 *
 * `space`: Proposal.space passa por `isSpaceId()` em acceptOrDeclineProposal
 * (cai pra "marketing" se não reconhecido) — não dá pra isolar com um valor
 * de espaço fictício como o teste de whatsapp/sync faz. Isolamento aqui é
 * por id único (cuid gerado) + limpeza explícita em afterEach, mesmo padrão
 * de repository.claim.integration.test.ts.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.accept.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// propostas/repository.ts importa (via clientes/repository, contratos/repository
// etc.) spaces/server, que puxa next/headers + @/auth — server-only, quebra a
// resolução do next-auth fora do runtime de requisição do Next.js (mesmo
// problema documentado no AGENTS.md e já contornado em validation.test.ts).
// auth() nunca é chamado de fato nestes testes: os fluxos exercitados sempre
// recebem `space` explícito (acceptOrDeclineProposal resolve via
// isSpaceId(proposal.space), nunca via cookie).
vi.mock("@/auth", () => ({ auth: vi.fn() }));

// getActiveSpaceId/getActiveSpace mockados fixos em "marketing" só pra
// contornar next/headers fora do runtime de requisição — NÃO é mais um
// workaround pro bug de space (corrigido: clientes/repository.getClient
// aceita spaceOverride, e generateAndSendContractForAccepted/createContract
// já passam o `space` da própria proposta, nunca dependendo deste mock). O
// teste "6." abaixo usa "solar" de propósito — se getClient regredisse a
// ignorar o override, esse mock fixo em "marketing" faria o teste falhar
// por não achar o cliente, expondo a regressão.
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
import type { ProposalItem } from "./types";
import { markPaid } from "@backend/lib/financeiro/repository";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";
// O repositório exige tenant explícito desde o hotfix financeiro: nada de
// herdar "leadforge" por omissão. Aqui os lançamentos nascem no tenant padrão
// e o teste diz isso em voz alta. `canSeeSensitive: true` porque a baixa em si
// não é o objeto destes testes — a proteção de remuneração tem suíte própria.
const ESCOPO = { tenantId: systemFinanceTenantId(), canSeeSensitive: true };

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];

async function createTestClient(
  overrides: Partial<Prisma.ClientCreateInput> = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Aceite ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      ...overrides,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestProposal(params: {
  clientId: string;
  dealId?: string;
  billingType: "ONE_TIME" | "RECURRING";
  price: number;
  status?: "SENT" | "VIEWED";
  space?: string;
}) {
  const item: ProposalItem = {
    kind: "service",
    refId: randomUUID(),
    name: "Serviço de teste",
    price: params.price,
    billingType: params.billingType,
  };
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: params.space ?? SPACE,
      clientId: params.clientId,
      dealId: params.dealId ?? null,
      shareToken: randomUUID(),
      title: `Proposta de teste ${randomUUID()}`,
      items: [item] as unknown as Prisma.InputJsonValue,
      total: params.price,
      status: params.status ?? "SENT",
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
      title: `Deal de teste ${randomUUID()}`,
      clientId,
      stage: "PROPOSAL_SENT",
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

async function cleanupProposals(proposalIds: string[], dealIds: string[]) {
  if (proposalIds.length === 0 && dealIds.length === 0) return;
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [{ proposalId: { in: proposalIds } }, { dealId: { in: dealIds } }],
    },
  });
  await prisma.invoice.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  // ContractVersion cascade ao apagar Contract.
  await prisma.contract.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  await prisma.proposalFollowUp.deleteMany({
    where: { proposalId: { in: proposalIds } },
  });
  // ProposalVersion cascade ao apagar Proposal.
  await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
}

afterEach(async () => {
  await cleanupProposals(
    createdProposalIds.splice(0),
    createdDealIds.splice(0),
  );
  for (const clientId of createdClientIds.splice(0)) {
    await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
  }
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("Aceite avulso (item ONE_TIME) — integração Postgres real", () => {
  it("1. aceite normal: Proposal vira ACCEPTED, exatamente 1 Invoice inicial com valor sem desconto Pix (proposta v1); Deal só vai pra WON depois do pagamento confirmado", async () => {
    const { acceptOrDeclineProposal } = await import("./repository");

    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      billingType: "ONE_TIME",
      price: 1000,
    });

    const result = await acceptOrDeclineProposal(
      proposal.shareToken as string,
      "ACCEPT",
      { ip: "127.0.0.1", userAgent: "vitest", paymentMethod: "pix" },
    );

    expect(result.status).toBe("ACCEPTED");

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(1);
    expect(Number(invoices[0].amount)).toBe(1000);
    expect(invoices[0].isInitialCharge).toBe(true);

    // ACCEPTED != WON (Client Activation/Conversion, Fase 9-PR2) — o aceite
    // em si não move mais o Deal.
    const dealAfterAccept = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfterAccept.stage).not.toBe("WON");

    // Só depois do pagamento da Invoice inicial confirmado é que o gate
    // financeiro avança o Deal.
    await markPaid(invoices[0].id, ESCOPO);

    const dealAfterPayment = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfterPayment.stage).toBe("WON");

    const clientAfterPayment = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfterPayment.status).toBe("ACTIVE");
  });

  it("1b. Client em NEGOTIATION (não só LEAD): pagamento da Invoice inicial ativa e ganha (revisão pós-#245)", async () => {
    const { acceptOrDeclineProposal } = await import("./repository");

    const client = await createTestClient({ status: "NEGOTIATION" });
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      billingType: "ONE_TIME",
      price: 1000,
    });

    await acceptOrDeclineProposal(proposal.shareToken as string, "ACCEPT", {
      ip: "127.0.0.1",
      userAgent: "vitest",
      paymentMethod: "pix",
    });
    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(1);

    await markPaid(invoices[0].id, ESCOPO);

    const clientAfter = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfter.status).toBe("ACTIVE");
    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).toBe("WON");
  });

  it.each(["PAUSED", "CANCELLED"] as const)(
    "1c. Client em %s NUNCA é reativado automaticamente pelo pagamento — Deal ainda ganha, Client fica como está",
    async (status) => {
      const { acceptOrDeclineProposal } = await import("./repository");

      const client = await createTestClient({ status });
      const deal = await createTestDeal(client.id);
      const proposal = await createTestProposal({
        clientId: client.id,
        dealId: deal.id,
        billingType: "ONE_TIME",
        price: 1000,
      });

      await acceptOrDeclineProposal(proposal.shareToken as string, "ACCEPT", {
        ip: "127.0.0.1",
        userAgent: "vitest",
        paymentMethod: "pix",
      });
      const invoices = await prisma.invoice.findMany({
        where: { proposalId: proposal.id },
      });

      await markPaid(invoices[0].id, ESCOPO);

      // O Deal converge pro mesmo desfecho (o pagamento é real) — o que NÃO
      // pode acontecer é o Client PAUSED/CANCELLED ser reativado por tabela.
      const clientAfter = await prisma.client.findUniqueOrThrow({
        where: { id: client.id },
      });
      expect(clientAfter.status).toBe(status);
      const dealAfter = await prisma.deal.findUniqueOrThrow({
        where: { id: deal.id },
      });
      expect(dealAfter.stage).toBe("WON");
    },
  );

  it("2. dois aceites concorrentes na MESMA proposta → exatamente 1 Invoice", async () => {
    const { acceptOrDeclineProposal } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      billingType: "ONE_TIME",
      price: 500,
    });

    const audit = {
      ip: "127.0.0.1",
      userAgent: "vitest-concurrent",
      paymentMethod: "credit_card",
    };
    const results = await Promise.allSettled([
      acceptOrDeclineProposal(proposal.shareToken as string, "ACCEPT", audit),
      acceptOrDeclineProposal(proposal.shareToken as string, "ACCEPT", audit),
    ]);

    // Dois desfechos são igualmente corretos pra chamada perdedora, e qual
    // deles ocorre depende de timing (não é determinístico, nem precisa
    // ser): (a) a escrita condicional de updateProposal já viu a proposta
    // ACCEPTED e rejeita ("já foi respondida"); (b) a leitura inicial da
    // chamada perdedora só aconteceu DEPOIS que a vencedora já tinha
    // terminado — nesse caso ela entra no ramo de retry (Fase 4.3C), vê que
    // a fatura já existe e retorna com sucesso sem criar nada de novo. O
    // invariante real, garantido pelos dois caminhos, é a fatura nunca
    // duplicar — não quantas chamadas "tiveram sucesso". Só descarta
    // qualquer rejeição que NÃO seja essa (erro de verdade, não corrida).
    for (const r of results) {
      if (r.status === "rejected") {
        expect(String(r.reason)).toMatch(/já foi respondida/);
      }
    }

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(1);

    const proposalAfter = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(proposalAfter.status).toBe("ACCEPTED");
  });

  it("3. falha na criação da Invoice: Proposal fica ACCEPTED sem Invoice, mas retry posterior completa a cobrança", async () => {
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
            .mockRejectedValue(
              new Error("falha simulada na criação da fatura"),
            ),
        };
      },
    );
    const { acceptOrDeclineProposal } = await import("./repository");

    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      billingType: "ONE_TIME",
      price: 750,
    });

    // FIX.12: o aceite NÃO falha por causa da cobrança — o cliente não é
    // mandado aceitar de novo. A pendência fica registrada para o reparo.
    const first = await acceptOrDeclineProposal(
      proposal.shareToken as string,
      "ACCEPT",
      { ip: "127.0.0.1", userAgent: "vitest", paymentMethod: "boleto" },
    );
    expect(first.status).toBe("ACCEPTED");
    expect(first.contractWarning).toMatch(/cobrança inicial/);
    expect(first.nextStep?.kind).toBe("NONE");
    const failureEvent = await prisma.commercialFlowEvent.findFirst({
      where: { proposalId: proposal.id, type: "billing.emission_failed" },
    });
    expect(failureEvent).not.toBeNull();

    const proposalAfterFailure = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(proposalAfterFailure.status).toBe("ACCEPTED");

    const invoicesAfterFailure = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoicesAfterFailure).toHaveLength(0);

    // Retry pelo MESMO caminho normal de aceite (mock de falha removido) —
    // agora recupera: acceptOrDeclineProposal detecta ACCEPTED + avulso +
    // sem Invoice e completa só a fatura que faltou, sem lançar.
    vi.resetModules();
    vi.doUnmock("@backend/lib/propostas/initial-charge-invoice");
    const { acceptOrDeclineProposal: acceptRetry } = await import(
      "./repository"
    );

    const retryResult = await acceptRetry(
      proposal.shareToken as string,
      "ACCEPT",
      { ip: "127.0.0.1", userAgent: "vitest-retry", paymentMethod: "boleto" },
    );
    expect(retryResult.status).toBe("ACCEPTED");
    // O repetido devolve o MESMO próximo passo: pagar a cobrança recém-criada.
    expect(retryResult.nextStep?.kind).toBe("PAYMENT");
    expect(retryResult.nextStep?.url).toMatch(/^\/cobranca\/[0-9a-f-]{36}$/);

    const invoicesAfterRetry = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoicesAfterRetry).toHaveLength(1);
    expect(Number(invoicesAfterRetry[0].amount)).toBe(750);
  });
});

describe("Aceite recorrente (item RECURRING) — integração Postgres real", () => {
  it("4. dois aceites concorrentes → exatamente 1 Contract, nunca Invoice no aceite", async () => {
    vi.doMock("@backend/lib/email/sender", async (importOriginal) => {
      const actual =
        await importOriginal<typeof import("@backend/lib/email/sender")>();
      return {
        ...actual,
        sendEmail: vi
          .fn()
          .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
      };
    });
    const { acceptOrDeclineProposal } = await import("./repository");

    const client = await createTestClient({
      personType: "PJ",
      cpfCnpj: "00000000000191",
    });
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      billingType: "RECURRING",
      price: 2000,
    });

    const audit = {
      ip: "127.0.0.1",
      userAgent: "vitest-concurrent-recorrente",
      paymentMethod: "credit_card",
    };
    const results = await Promise.allSettled([
      acceptOrDeclineProposal(proposal.shareToken as string, "ACCEPT", audit),
      acceptOrDeclineProposal(proposal.shareToken as string, "ACCEPT", audit),
    ]);

    // Recorrente não tem ramo de retry (Fase 4.3C é avulso-only) — a chamada
    // perdedora sempre rejeita com "já foi respondida". Mesmo assim só
    // valida a mensagem em vez de contar fulfilled/rejected: o invariante
    // real é o Contract nunca duplicar.
    for (const r of results) {
      if (r.status === "rejected") {
        expect(String(r.reason)).toMatch(/já foi respondida/);
      }
    }

    const contracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(contracts).toHaveLength(1);

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(0);

    // ACCEPTED != WON também no recorrente — nem o aceite nem a corrida
    // ativam o Client ou ganham o Deal (Fase 9-PR2).
    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
    const clientAfter = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfter.status).not.toBe("ACTIVE");
  }, 20_000);

  it("5. aceite normal (sem concorrência) gera Contract e continua sem Invoice antes da assinatura", async () => {
    vi.doMock("@backend/lib/email/sender", async (importOriginal) => {
      const actual =
        await importOriginal<typeof import("@backend/lib/email/sender")>();
      return {
        ...actual,
        sendEmail: vi
          .fn()
          .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
      };
    });
    const { acceptOrDeclineProposal } = await import("./repository");

    const client = await createTestClient({
      personType: "PF",
      cpfCnpj: "00000000000",
    });
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal({
      clientId: client.id,
      dealId: deal.id,
      billingType: "RECURRING",
      price: 1500,
    });

    const result = await acceptOrDeclineProposal(
      proposal.shareToken as string,
      "ACCEPT",
      { ip: "127.0.0.1", userAgent: "vitest", paymentMethod: "pix" },
    );
    expect(result.status).toBe("ACCEPTED");

    const contracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(contracts).toHaveLength(1);

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(0);

    // ACCEPTED != ACTIVE/WON no recorrente — só a assinatura do contrato
    // ativa o Client, e só a obrigação inicial paga ganha o Deal (Fase 9-PR2).
    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
    const clientAfter = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfter.status).not.toBe("ACTIVE");
  });

  it("6. Proposal em space diferente do default ('solar'): getClient encontra o Client no mesmo space e gera exatamente 1 Contract", async () => {
    vi.doMock("@backend/lib/email/sender", async (importOriginal) => {
      const actual =
        await importOriginal<typeof import("@backend/lib/email/sender")>();
      return {
        ...actual,
        sendEmail: vi
          .fn()
          .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
      };
    });
    const { acceptOrDeclineProposal } = await import("./repository");

    // Cliente e proposta em "solar" — NÃO no space default ("marketing", que
    // é o que getActiveSpaceId() mockado no topo do arquivo sempre devolve).
    // Se generateAndSendContractForAccepted/createContract regredissem a
    // chamar getClient sem spaceOverride, a busca cairia em "marketing" via
    // esse mock e não encontraria este cliente — o teste falharia por
    // "cliente sem e-mail válido" (client null) em vez de gerar o contrato.
    const client = await createTestClient({
      space: "solar",
      personType: "PJ",
      cpfCnpj: "00000000000191",
    });
    const proposal = await createTestProposal({
      clientId: client.id,
      billingType: "RECURRING",
      price: 3000,
      space: "solar",
    });

    const result = await acceptOrDeclineProposal(
      proposal.shareToken as string,
      "ACCEPT",
      { ip: "127.0.0.1", userAgent: "vitest-solar", paymentMethod: "pix" },
    );
    expect(result.status).toBe("ACCEPTED");
    // O que esta correção prova: o contractWarning, se houver, NUNCA é por
    // "cliente sem e-mail válido" — esse era o sintoma exato do bug de
    // getClient (cliente não encontrado por resolver o space errado).
    expect(result.contractWarning).not.toMatch(/e-mail válido/);
    // Nem por "Contrato não encontrado" — esse era o sintoma exato do bug de
    // sendContract → getContract (mesmo padrão: getActiveSpaceId em vez do
    // space já conhecido da Proposal), agora corrigido via spaceOverride.
    // Com os dois bugs corrigidos, o Contract em "solar" é sempre encontrado
    // e enviado — o único jeito de contractWarning existir aqui é a falha de
    // envio deliberadamente mockada acima (sem SMTP em teste).
    expect(result.contractWarning).not.toMatch(/Contrato não encontrado/);
    expect(result.contractWarning).toMatch(/e-mail não foi enviado/);

    const contracts = await prisma.contract.findMany({
      where: { proposalId: proposal.id },
    });
    expect(contracts).toHaveLength(1);
    expect(contracts[0].space).toBe("solar");
    expect(contracts[0].clientId).toBe(client.id);
  });
});

describe("Proposta editada depois que o cliente abriu a página", () => {
  // Mudança material (itens, desconto, plano) sobe `version` e mantém o mesmo
  // link na v1: quem estava com a página aberta via o preço antigo.
  async function editedProposal() {
    const client = await createTestClient();
    const proposal = await createTestProposal({
      clientId: client.id,
      billingType: "ONE_TIME",
      price: 1000,
    });
    const seenVersion = proposal.version;
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: { version: seenVersion + 1, total: 1500 },
    });
    return { proposal, seenVersion };
  }

  it("aceite com a versão antiga é recusado: nada aceito, nada cobrado", async () => {
    const { acceptOrDeclineProposal, PROPOSAL_UPDATED_MESSAGE } = await import(
      "./repository"
    );
    const { proposal, seenVersion } = await editedProposal();

    await expect(
      acceptOrDeclineProposal(proposal.shareToken as string, "ACCEPT", {
        ip: "127.0.0.1",
        userAgent: "vitest",
        paymentMethod: "pix",
        expectedVersion: seenVersion,
      }),
    ).rejects.toThrow(PROPOSAL_UPDATED_MESSAGE);

    const after = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(after.status).toBe("SENT");
    expect(after.acceptedAt).toBeNull();
    expect(
      await prisma.invoice.count({ where: { proposalId: proposal.id } }),
    ).toBe(0);
  });

  it("recusa com a versão antiga também é recusada", async () => {
    const { acceptOrDeclineProposal, PROPOSAL_UPDATED_MESSAGE } = await import(
      "./repository"
    );
    const { proposal, seenVersion } = await editedProposal();

    await expect(
      acceptOrDeclineProposal(proposal.shareToken as string, "DECLINE", {
        ip: null,
        userAgent: null,
        paymentMethod: null,
        expectedVersion: seenVersion,
      }),
    ).rejects.toThrow(PROPOSAL_UPDATED_MESSAGE);
    expect(
      (
        await prisma.proposal.findUniqueOrThrow({
          where: { id: proposal.id },
        })
      ).status,
    ).toBe("SENT");
  });

  it("versão vista igual à atual: aceita e grava essa versão", async () => {
    const { acceptOrDeclineProposal } = await import("./repository");
    const { proposal, seenVersion } = await editedProposal();

    const result = await acceptOrDeclineProposal(
      proposal.shareToken as string,
      "ACCEPT",
      {
        ip: "127.0.0.1",
        userAgent: "vitest",
        paymentMethod: "pix",
        expectedVersion: seenVersion + 1,
      },
    );
    expect(result.status).toBe("ACCEPTED");
    expect(
      (
        await prisma.proposal.findUniqueOrThrow({
          where: { id: proposal.id },
        })
      ).acceptedVersion,
    ).toBe(seenVersion + 1);
  });

  it("edição entre a leitura do aceite e a gravação: o claim não grava a versão antiga", async () => {
    // `acceptOrDeclineProposal` leu a versão N e passou na checagem; o
    // painel salvou a N+1 antes de `updateProposal` gravar o aceite.
    const { updateProposal, PROPOSAL_UPDATED_MESSAGE } = await import(
      "./repository"
    );
    const { proposal, seenVersion } = await editedProposal();

    await expect(
      updateProposal(
        proposal.id,
        { status: "ACCEPTED" },
        undefined,
        SPACE,
        {
          acceptedAt: new Date(),
          acceptedIp: "127.0.0.1",
          acceptedUserAgent: "vitest",
          acceptedVersion: seenVersion,
          paymentMethod: "pix",
        },
        "America/Sao_Paulo",
      ),
    ).rejects.toThrow(PROPOSAL_UPDATED_MESSAGE);
    expect(
      (
        await prisma.proposal.findUniqueOrThrow({
          where: { id: proposal.id },
        })
      ).status,
    ).toBe("SENT");
  });
});
