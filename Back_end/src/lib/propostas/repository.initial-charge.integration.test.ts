/**
 * FIX.12 — aceite → cobrança inicial → próximo passo. Integração contra o
 * Postgres de TESTE (concorrência e índice único reais não se provam com mock).
 *
 * Cobre: avulso, setup, entrada fixa/percentual, recorrente, híbrido, dois
 * setups, clique duplo/Promise.all/refresh, aceite repetido, proposta aceita
 * não editável, e-mail único e sua falha, retomada pelo e-mail, desconto Pix só
 * no Pix, método não permitido, valor adulterado (snapshot aceito), outro
 * tenant, fatura inicial sem recorrência, gateway indisponível, pagamento
 * vencido e ContractedService único.
 *
 * Nenhum teste alcança SMTP ou Mercado Pago reais.
 *
 * Como rodar: node scripts/run-with-test-env.mjs vitest run repository.initial-charge.integration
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
  return {
    ...actual,
    sendEmail: vi.fn().mockResolvedValue({ success: true }),
  };
});
// Gateway indisponível: o aceite não pode depender dele.
vi.mock("@backend/lib/pagamentos", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/pagamentos")>();
  return {
    ...actual,
    gateway: {
      createPayment: vi.fn().mockRejectedValue(new Error("MP fora do ar")),
      getPayment: vi.fn().mockRejectedValue(new Error("MP fora do ar")),
      cancelPayment: vi.fn().mockRejectedValue(new Error("MP fora do ar")),
    },
    paymentsConfigured: vi.fn().mockReturnValue(false),
  };
});

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { markPaid } from "@backend/lib/financeiro/repository";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";
import { gateway } from "@backend/lib/pagamentos";
import type { CommercialTermsV2 } from "./commercial-terms";
import type { ProposalItem } from "./types";

const ESCOPO = { tenantId: systemFinanceTenantId(), canSeeSensitive: true };
const TENANT_ID = "leadforge";
const SPACE = "marketing";

const proposalIds: string[] = [];
const clientIds: string[] = [];
const serviceIds: string[] = [];

async function createClient(overrides: Partial<Prisma.ClientCreateInput> = {}) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste FIX12 ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      personType: "PJ",
      cpfCnpj: "00000000000191",
      ...overrides,
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createService() {
  const service = await prisma.service.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      name: `Serviço FIX12 ${randomUUID()}`,
    },
  });
  serviceIds.push(service.id);
  return service;
}

function terms(
  overrides: Partial<CommercialTermsV2> = {},
  pixBps = 1000,
  discountEnabled?: boolean,
): CommercialTermsV2 {
  return {
    version: 2,
    paymentMethods: {
      pix: {
        enabled: true,
        discountBps: pixBps,
        ...(discountEnabled === undefined ? {} : { discountEnabled }),
      },
      creditCard: { enabled: true, maxInstallments: 12 },
      boleto: { enabled: true },
    },
    ...overrides,
  };
}

async function createProposal(params: {
  clientId: string;
  items: ProposalItem[];
  total?: number;
  commercialTerms?: CommercialTermsV2;
  status?: "SENT" | "ACCEPTED";
  withVersion?: boolean;
  /** Setup parcelado do plano v2 (só vale com `commercialTerms`). */
  setup?: { count: number; cadence: number };
  billingCadence?: "MONTHLY" | "YEARLY";
}) {
  const v2 = params.commercialTerms;
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      shareToken: randomUUID(),
      title: `Proposta FIX12 ${randomUUID()}`,
      items: params.items as unknown as Prisma.InputJsonValue,
      total: params.total ?? params.items[0]?.price ?? 0,
      status: params.status ?? "SENT",
      billingCadence: params.billingCadence ?? null,
      ...(v2
        ? {
            billingPlanVersion: 2,
            contractTermMonths: 12,
            recurringCadenceMonths: 1,
            setupInstallmentCount: params.setup?.count ?? 1,
            setupInstallmentCadenceMonths: params.setup?.cadence ?? 1,
            commercialTermsSnapshot: v2 as unknown as Prisma.InputJsonValue,
          }
        : {}),
    },
  });
  proposalIds.push(proposal.id);
  if (params.withVersion) {
    await prisma.proposalVersion.create({
      data: {
        tenantId: TENANT_ID,
        proposalId: proposal.id,
        version: proposal.version,
        snapshot: {
          title: proposal.title,
          items: params.items,
          discount: null,
          commercialTermsSnapshot: v2 ?? null,
          ...(v2
            ? {
                setupInstallmentCount: params.setup?.count ?? 1,
                setupInstallmentCadenceMonths: params.setup?.cadence ?? 1,
              }
            : {}),
        } as unknown as Prisma.InputJsonValue,
      },
    });
  }
  return proposal;
}

const oneTime = (
  price: number,
  refId: string = randomUUID(),
): ProposalItem => ({
  kind: "service",
  refId,
  name: "Serviço avulso",
  price,
  billingType: "ONE_TIME",
});
const recurring = (
  price: number,
  setupPrice: number | null = null,
  refId: string = randomUUID(),
): ProposalItem => ({
  kind: "service",
  refId,
  name: "Serviço recorrente",
  price,
  billingType: "RECURRING",
  setupPrice,
});

const audit = (paymentMethod: string | null = null) => ({
  ip: "127.0.0.1",
  userAgent: "vitest",
  paymentMethod,
});

async function accept(token: string, paymentMethod: string | null = null) {
  const { acceptOrDeclineProposal } = await import("./repository");
  return acceptOrDeclineProposal(token, "ACCEPT", audit(paymentMethod));
}

const emailRows = (invoiceId: string) =>
  prisma.emailDeliveryQueue.count({
    where: { idempotencyKey: `billing.charge_issued:${invoiceId}` },
  });

afterEach(async () => {
  const pIds = proposalIds.splice(0);
  const cIds = clientIds.splice(0);
  const sIds = serviceIds.splice(0);
  const contracts = await prisma.contract.findMany({
    where: { proposalId: { in: pIds } },
    select: { id: true },
  });
  const contractIds = contracts.map((c) => c.id);
  const invoices = await prisma.invoice.findMany({
    where: { proposalId: { in: pIds } },
    select: { id: true },
  });
  await prisma.emailDeliveryQueue.deleteMany({
    where: {
      OR: [
        {
          idempotencyKey: {
            in: invoices.map((i) => `billing.charge_issued:${i.id}`),
          },
        },
        { clientId: { in: cIds } },
      ],
    },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: { proposalId: { in: pIds } },
  });
  await prisma.task.deleteMany({
    where: {
      OR: [{ proposalId: { in: pIds } }, { contractId: { in: contractIds } }],
    },
  });
  await prisma.contractedService.deleteMany({
    where: {
      OR: [{ proposalId: { in: pIds } }, { contractId: { in: contractIds } }],
    },
  });
  await prisma.invoice.deleteMany({
    where: {
      OR: [{ proposalId: { in: pIds } }, { contractId: { in: contractIds } }],
    },
  });
  await prisma.contract.deleteMany({ where: { proposalId: { in: pIds } } });
  await prisma.proposalFollowUp.deleteMany({
    where: { proposalId: { in: pIds } },
  });
  await prisma.proposal.deleteMany({ where: { id: { in: pIds } } });
  for (const id of cIds) {
    await prisma.client.delete({ where: { id } }).catch(() => {});
  }
  for (const id of sIds) {
    await prisma.service.delete({ where: { id } }).catch(() => {});
  }
  vi.clearAllMocks();
  vi.resetModules();
});

describe("avulso: aceite cria UMA cobrança inicial e leva ao pagamento", () => {
  it("1. fatura inicial não recorrente, token no INSERT, 3 dias, e-mail único, next=PAYMENT com o mesmo token", async () => {
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(900)],
    });

    const result = await accept(proposal.shareToken as string, "boleto");

    expect(result.status).toBe("ACCEPTED");
    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(1);
    const inv = invoices[0];
    expect(Number(inv.amount)).toBe(900);
    expect(inv.isInitialCharge).toBe(true);
    expect(inv.recurring).toBe(false);
    expect(inv.recurringGroupId).toBeNull();
    expect(inv.recurrenceManagedBy).toBeNull();
    expect(inv.lineType).toBe("SETUP");
    expect(inv.contractId).toBeNull();
    expect(inv.shareToken).toMatch(/^[0-9a-f-]{36}$/);
    const days = Math.round((inv.dueDate.getTime() - Date.now()) / 86_400_000);
    expect(days).toBeGreaterThanOrEqual(2);
    expect(days).toBeLessThanOrEqual(3);

    // next: caminho relativo com o token público — nunca ids internos.
    expect(result.nextStep).toEqual({
      kind: "PAYMENT",
      url: `/cobranca/${inv.shareToken}`,
    });
    expect(JSON.stringify(result.nextStep)).not.toContain(inv.id);
    expect(JSON.stringify(result.nextStep)).not.toContain(proposal.id);
    expect(JSON.stringify(result.nextStep)).not.toContain(client.id);

    // E-mail: UMA entrega com a chave billing.charge_issued:<invoiceId>.
    expect(await emailRows(inv.id)).toBe(1);
    const created = await prisma.commercialFlowEvent.count({
      where: {
        proposalId: proposal.id,
        type: "billing.initial_charge_created",
      },
    });
    expect(created).toBe(1);

    // Gateway indisponível não participou do aceite.
    expect(gateway.createPayment).not.toHaveBeenCalled();
  });

  it("2. clique duplo / Promise.all / refresh: a mesma Invoice, o mesmo próximo passo, um e-mail", async () => {
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(500)],
    });

    const results = await Promise.all([
      accept(proposal.shareToken as string, "boleto"),
      accept(proposal.shareToken as string, "boleto"),
      accept(proposal.shareToken as string, "boleto"),
    ]);
    // Aceite repetido NÃO é erro: 200 com o mesmo próximo passo.
    for (const r of results) expect(r.status).toBe("ACCEPTED");

    const refresh = await accept(proposal.shareToken as string, "boleto");
    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(1);
    const url = `/cobranca/${invoices[0].shareToken}`;
    expect(refresh.nextStep?.url).toBe(url);
    for (const r of results) {
      if (r.nextStep?.kind === "PAYMENT") expect(r.nextStep.url).toBe(url);
    }
    expect(await emailRows(invoices[0].id)).toBe(1);
    // A trilha do 1º aceite não foi regravada.
    const accepted = await prisma.commercialFlowEvent.count({
      where: { proposalId: proposal.id, type: "proposal.accepted" },
    });
    expect(accepted).toBe(1);
  });

  it("3. dois setups/avulsos numa proposta: uma única cobrança agregada", async () => {
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(900), oneTime(300)],
      total: 1200,
    });
    await accept(proposal.shareToken as string);
    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(1);
    expect(Number(invoices[0].amount)).toBe(1200);
  });

  it("4. e-mail falha (cliente sem e-mail): aceite e fatura permanecem; fica billing.emission_failed e o reenvio é possível", async () => {
    const client = await createClient({ email: null });
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(400)],
    });

    const result = await accept(proposal.shareToken as string);

    expect(result.status).toBe("ACCEPTED");
    expect(result.nextStep?.kind).toBe("PAYMENT");
    expect(
      await prisma.invoice.count({ where: { proposalId: proposal.id } }),
    ).toBe(1);
    const failed = await prisma.commercialFlowEvent.count({
      where: { proposalId: proposal.id, type: "billing.emission_failed" },
    });
    expect(failed).toBeGreaterThanOrEqual(1);
    const stored = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(stored.status).toBe("ACCEPTED");
  });

  it("5. retomada pelo e-mail: o link do e-mail é a mesma Invoice (getInvoiceByShareToken)", async () => {
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(250)],
    });
    const result = await accept(proposal.shareToken as string, "boleto");
    const { getInvoiceByShareToken, buildChargeLink } = await import(
      "@backend/lib/cobranca/repository"
    );
    const token = result.nextStep!.url!.replace("/cobranca/", "");
    const view = await getInvoiceByShareToken(token);
    expect(view?.invoice.amount).toBe(250);
    expect(view?.invoice.status).toBe("PENDING");
    expect(buildChargeLink(token)).toContain(`/cobranca/${token}`);
    // O e-mail não cria outra fatura ao ser reenviado.
    const { sendChargeEmail } = await import(
      "@backend/lib/cobranca/repository"
    );
    await sendChargeEmail(view!.invoice.id);
    expect(
      await prisma.invoice.count({ where: { proposalId: proposal.id } }),
    ).toBe(1);
    expect(await emailRows(view!.invoice.id)).toBe(1);
  });

  it("6. falha ao criar a cobrança: aceite permanece, sem erro ao cliente, e o reparo cria UMA fatura", async () => {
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
            .mockRejectedValue(new Error("banco indisponível")),
        };
      },
    );
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(700)],
    });
    const first = await accept(proposal.shareToken as string);
    expect(first.status).toBe("ACCEPTED");
    expect(first.nextStep?.kind).toBe("NONE");
    expect(
      await prisma.invoice.count({ where: { proposalId: proposal.id } }),
    ).toBe(0);

    vi.resetModules();
    vi.doUnmock("@backend/lib/propostas/initial-charge-invoice");
    // Reconciliador em lote (cron horário) repara sem o cliente aceitar de novo.
    const { reconcileAcceptedProposals } = await import(
      "@backend/lib/comercial/reconciliacao"
    );
    await reconcileAcceptedProposals({
      tenantId: TENANT_ID,
      space: SPACE,
    } as never);
    // Mesmo que o lote não tenha alcançado, o refresh do cliente também repara.
    const again = await accept(proposal.shareToken as string);
    expect(again.nextStep?.kind).toBe("PAYMENT");
    expect(
      await prisma.invoice.count({ where: { proposalId: proposal.id } }),
    ).toBe(1);
  });
});

describe("entrada (fixa e percentual)", () => {
  it.each([
    [
      "percentual 50%",
      { mode: "PERCENTAGE", percentBps: 5000, balanceDueDays: 30 } as const,
      1000,
      1000,
    ],
    [
      "fixa de 600 reais",
      { mode: "FIXED", fixedCents: 60_000, balanceDueDays: 30 } as const,
      600,
      1400,
    ],
  ])(
    "%s sobre R$2.000: cobrança inicial = entrada, saldo em fatura própria não inicial",
    async (_nome, downPayment, entrada, saldo) => {
      const client = await createClient();
      const proposal = await createProposal({
        clientId: client.id,
        items: [oneTime(2000)],
        commercialTerms: terms({ downPayment }, 0),
        withVersion: true,
      });

      const result = await accept(proposal.shareToken as string, "boleto");

      const invoices = await prisma.invoice.findMany({
        where: { proposalId: proposal.id },
        orderBy: { isInitialCharge: "desc" },
      });
      expect(invoices).toHaveLength(2);
      const [initial, balance] = invoices;
      expect(initial.isInitialCharge).toBe(true);
      expect(Number(initial.amount)).toBe(entrada);
      expect(balance.isInitialCharge).toBe(false);
      expect(Number(balance.amount)).toBe(saldo);
      for (const i of invoices) {
        expect(i.recurring).toBe(false);
        expect(i.recurringGroupId).toBeNull();
      }
      const balanceDays = Math.round(
        (balance.dueDate.getTime() - Date.now()) / 86_400_000,
      );
      expect(balanceDays).toBeGreaterThanOrEqual(29);
      // O redirect vai para a ENTRADA; só ela recebe o e-mail do aceite.
      expect(result.nextStep?.url).toBe(`/cobranca/${initial.shareToken}`);
      expect(await emailRows(initial.id)).toBe(1);
      expect(await emailRows(balance.id)).toBe(0);
    },
  );

  it("PATCH recusa entrada maior que o elegível e saldo sem prazo (servidor valida)", async () => {
    const { updateProposal } = await import("./repository");
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(500)],
      commercialTerms: terms(),
      status: "SENT",
    });
    await expect(
      updateProposal(
        proposal.id,
        {
          commercialTermsSnapshot: terms({
            downPayment: {
              mode: "FIXED",
              fixedCents: 50_001,
              balanceDueDays: 10,
            },
          }),
        },
        undefined,
        SPACE,
      ),
    ).rejects.toThrow(/entrada/i);
    await expect(
      updateProposal(
        proposal.id,
        {
          commercialTermsSnapshot: terms({
            downPayment: { mode: "FIXED", fixedCents: 10_000 },
          }),
        },
        undefined,
        SPACE,
      ),
    ).rejects.toThrow(/saldo/i);
  });
});

describe("forma de pagamento e desconto Pix (D6)", () => {
  it("Pix aplica o desconto do snapshot e a fatura só quita no Pix; boleto não recebe desconto e aceita Pix/cartão", async () => {
    const { resolveInvoiceAllowedMethods } = await import(
      "@backend/lib/cobranca/gate"
    );
    const client = await createClient();
    const viaPix = await createProposal({
      clientId: client.id,
      items: [oneTime(1000)],
      commercialTerms: terms({}, 1000),
      withVersion: true,
    });
    const viaBoleto = await createProposal({
      clientId: client.id,
      items: [oneTime(1000)],
      commercialTerms: terms({}, 1000),
      withVersion: true,
    });

    await accept(viaPix.shareToken as string, "pix");
    await accept(viaBoleto.shareToken as string, "boleto");

    const pixInvoice = await prisma.invoice.findFirstOrThrow({
      where: { proposalId: viaPix.id },
    });
    const boletoInvoice = await prisma.invoice.findFirstOrThrow({
      where: { proposalId: viaBoleto.id },
    });
    expect(Number(pixInvoice.amount)).toBe(900);
    expect(Number(boletoInvoice.amount)).toBe(1000);
    expect(await resolveInvoiceAllowedMethods(pixInvoice.id)).toEqual(["pix"]);
    expect(await resolveInvoiceAllowedMethods(boletoInvoice.id)).toEqual([
      "pix",
      "credit_card",
      "debit_card",
      "boleto",
    ]);
  });

  it("método não habilitado no snapshot → 400 e a proposta NÃO é aceita", async () => {
    const snapshot = terms({}, 0);
    snapshot.paymentMethods.boleto.enabled = false;
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(300)],
      commercialTerms: snapshot,
    });

    await expect(
      accept(proposal.shareToken as string, "boleto"),
    ).rejects.toThrow(/Forma de pagamento/);

    const stored = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(stored.status).toBe("SENT");
    expect(
      await prisma.invoice.count({ where: { proposalId: proposal.id } }),
    ).toBe(0);
  });
});

describe("proposta aceita é congelada", () => {
  it("itens, desconto e condições financeiras não mudam; título e notas sim", async () => {
    const { updateProposal } = await import("./repository");
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(800)],
      commercialTerms: terms({}, 500),
      withVersion: true,
    });
    await accept(proposal.shareToken as string, "boleto");

    await expect(
      updateProposal(
        proposal.id,
        { items: [{ kind: "service", refId: randomUUID(), price: 1 }] },
        undefined,
        SPACE,
      ),
    ).rejects.toThrow(/Proposta aceita/);
    await expect(
      updateProposal(proposal.id, { discount: 50 }, undefined, SPACE),
    ).rejects.toThrow(/Proposta aceita/);
    await expect(
      updateProposal(
        proposal.id,
        { commercialTermsSnapshot: terms({}, 0) },
        undefined,
        SPACE,
      ),
    ).rejects.toThrow(/Proposta aceita/);

    const ok = await updateProposal(
      proposal.id,
      { title: "Novo título", notes: "obs" },
      undefined,
      SPACE,
    );
    expect(ok.title).toBe("Novo título");
    expect(ok.status).toBe("ACCEPTED");
  });

  it("valor adulterado depois do aceite não vira cobrança: vale o snapshot da versão aceita", async () => {
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(1000)],
      withVersion: true,
    });
    await accept(proposal.shareToken as string, "boleto");
    // Simula a cobrança que não saiu e uma linha da proposta adulterada por fora.
    const first = await prisma.invoice.findFirstOrThrow({
      where: { proposalId: proposal.id },
    });
    await prisma.emailDeliveryQueue.deleteMany({
      where: { idempotencyKey: `billing.charge_issued:${first.id}` },
    });
    await prisma.invoice.delete({ where: { id: first.id } });
    await prisma.proposal.update({
      where: { id: proposal.id },
      data: {
        items: [oneTime(1)] as unknown as Prisma.InputJsonValue,
        total: 1,
      },
    });

    const { ensureAcceptedProposalArtifacts, getProposal } = await import(
      "./repository"
    );
    const dto = (await getProposal(proposal.id, SPACE))!;
    expect(dto.items[0].price).toBe(1); // a linha editável está adulterada
    const outcome = await ensureAcceptedProposalArtifacts(dto, SPACE);
    expect(outcome.kind).toBe("created");
    const rebuilt = await prisma.invoice.findFirstOrThrow({
      where: { proposalId: proposal.id },
    });
    expect(Number(rebuilt.amount)).toBe(1000);
  });
});

describe("recorrente e híbrido: contrato primeiro, cobrança inicial depois da assinatura", () => {
  it("híbrido (setup R$900 + mensal R$500): aceite → SIGN_CONTRACT sem fatura; assinatura → setup inicial (3 dias, não recorrente) + e-mail; ContractedService só depois do pagamento", async () => {
    const service = await createService();
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [recurring(500, 900, service.id)],
      total: 500,
      withVersion: true,
    });

    const result = await accept(proposal.shareToken as string, "boleto");

    expect(result.nextStep?.kind).toBe("SIGN_CONTRACT");
    const contract = await prisma.contract.findFirstOrThrow({
      where: { proposalId: proposal.id },
    });
    expect(result.nextStep?.url).toBe(`/contrato/${contract.shareToken}`);
    // Nenhuma cobrança antes da assinatura (D1).
    expect(
      await prisma.invoice.count({ where: { proposalId: proposal.id } }),
    ).toBe(0);

    const { signContractByShareToken } = await import(
      "@backend/lib/contratos/repository"
    );
    const { resolveNextStepForContract } = await import(
      "./initial-charge-invoice"
    );
    const signed = await signContractByShareToken(
      contract.shareToken as string,
      {
        ip: "127.0.0.1",
        userAgent: "vitest",
        signedByName: "Cliente Teste",
        signedByDocument: null,
      },
    );

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    const setup = invoices.find((i) => i.lineType === "SETUP")!;
    const fees = invoices.filter((i) => i.lineType === "RECURRING_FEE");
    expect(Number(setup.amount)).toBe(900);
    expect(setup.isInitialCharge).toBe(true);
    expect(setup.recurring).toBe(false);
    expect(setup.recurringGroupId).toBeNull();
    expect(fees.length).toBeGreaterThan(0);
    expect(fees.every((f) => !f.isInitialCharge && f.recurring)).toBe(true);
    expect(Number(fees[0].amount)).toBe(500);
    expect(await emailRows(setup.id)).toBe(1);

    const next = await resolveNextStepForContract(signed);
    expect(next).toEqual({
      kind: "PAYMENT",
      url: `/cobranca/${setup.shareToken}`,
    });

    // D4: nada de ContractedService antes do pagamento da cobrança inicial.
    expect(
      await prisma.contractedService.count({
        where: { contractId: signed.id },
      }),
    ).toBe(0);
    await markPaid(setup.id, ESCOPO);
    expect(
      await prisma.contractedService.count({
        where: { contractId: signed.id },
      }),
    ).toBe(1);
    // Replay da baixa/ativação não duplica.
    const { activateSignedContractAfterInitialCharge } = await import(
      "@backend/lib/contratos/repository"
    );
    await Promise.all([
      activateSignedContractAfterInitialCharge(proposal.id, TENANT_ID, SPACE),
      activateSignedContractAfterInitialCharge(proposal.id, TENANT_ID, SPACE),
    ]);
    expect(
      await prisma.contractedService.count({
        where: { contractId: signed.id },
      }),
    ).toBe(1);
  });

  it("recorrente puro: aceite → SIGN_CONTRACT; assinatura ativa o serviço (não há setup) e o próximo passo é a 1ª mensalidade", async () => {
    const service = await createService();
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [recurring(800, null, service.id)],
      total: 800,
    });
    const result = await accept(proposal.shareToken as string);
    expect(result.nextStep?.kind).toBe("SIGN_CONTRACT");

    const contract = await prisma.contract.findFirstOrThrow({
      where: { proposalId: proposal.id },
    });
    const { signContractByShareToken } = await import(
      "@backend/lib/contratos/repository"
    );
    const { resolveNextStepForContract } = await import(
      "./initial-charge-invoice"
    );
    const signed = await signContractByShareToken(
      contract.shareToken as string,
      {
        ip: null,
        userAgent: null,
        signedByName: "Cliente Teste",
        signedByDocument: null,
      },
    );
    expect(
      await prisma.contractedService.count({
        where: { contractId: signed.id },
      }),
    ).toBe(1);
    expect(
      await prisma.invoice.count({
        where: { proposalId: proposal.id, lineType: "SETUP" },
      }),
    ).toBe(0);
    const next = await resolveNextStepForContract(signed);
    expect(next.kind).toBe("PAYMENT");
    const first = await prisma.invoice.findFirstOrThrow({
      where: { proposalId: proposal.id, isInitialCharge: true },
    });
    expect(first.recurring).toBe(true); // a mensalidade fica no motor recorrente
    expect(next.url).toBe(`/cobranca/${first.shareToken}`);
  });
});

describe("pagamento, vencimento e concorrência", () => {
  it("pagamento VENCIDO ainda libera o serviço e a proposta continua ACCEPTED", async () => {
    const service = await createService();
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(600, service.id)],
    });
    await accept(proposal.shareToken as string, "boleto");
    const inv = await prisma.invoice.findFirstOrThrow({
      where: { proposalId: proposal.id },
    });
    await prisma.invoice.update({
      where: { id: inv.id },
      data: { dueDate: new Date(Date.now() - 10 * 86_400_000) },
    });

    const { runBillingCycle } = await import(
      "@backend/lib/cobranca/repository"
    );
    await runBillingCycle(SPACE);
    expect(
      (await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } }))
        .status,
    ).toBe("ACCEPTED");
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } }))
        .status,
    ).toBe("PENDING");

    await markPaid(inv.id, ESCOPO);
    expect(
      await prisma.contractedService.count({
        where: { proposalId: proposal.id },
      }),
    ).toBe(1);
  });

  it("webhook × polling (afterInvoiceSettled concorrente) → exatamente 1 ContractedService", async () => {
    const service = await createService();
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(300, service.id)],
    });
    await accept(proposal.shareToken as string);
    const inv = await prisma.invoice.findFirstOrThrow({
      where: { proposalId: proposal.id },
    });
    const { afterInvoiceSettled } = await import(
      "@backend/lib/cobranca/repository"
    );
    const ctx = {
      id: inv.id,
      tenantId: inv.tenantId,
      space: inv.space,
      clientId: inv.clientId,
      proposalId: inv.proposalId,
      dueDate: inv.dueDate,
    };
    await Promise.all([
      afterInvoiceSettled(ctx, new Date()),
      afterInvoiceSettled(ctx, new Date()),
    ]);
    expect(
      await prisma.contractedService.count({
        where: { proposalId: proposal.id },
      }),
    ).toBe(1);
  });

  it("índices únicos: 2ª cobrança inicial ativa e 2º ContractedService são recusados pelo banco; createContractedService relê o existente", async () => {
    const service = await createService();
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(100, service.id)],
      status: "ACCEPTED",
    });
    const base = {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      type: "RECEIVABLE" as const,
      description: "dup",
      amount: 10,
      dueDate: new Date(),
      proposalId: proposal.id,
      lineType: "SETUP" as const,
      isInitialCharge: true,
    };
    await prisma.invoice.create({ data: base });
    await expect(prisma.invoice.create({ data: base })).rejects.toMatchObject({
      code: "P2002",
    });
    // Cancelada não conta: dá para reemitir.
    await prisma.invoice.updateMany({
      where: { proposalId: proposal.id },
      data: { status: "CANCELLED" },
    });
    await expect(prisma.invoice.create({ data: base })).resolves.toBeDefined();

    const { createContractedService } = await import(
      "@backend/lib/clientes/servicos-contratados"
    );
    const input = {
      clientId: client.id,
      proposalId: proposal.id,
      serviceId: service.id,
      serviceName: "Serviço",
    };
    const results = await Promise.all([
      createContractedService(input, SPACE),
      createContractedService(input, SPACE),
    ]);
    expect(results[0].id).toBe(results[1].id);
    expect(
      await prisma.contractedService.count({
        where: { proposalId: proposal.id },
      }),
    ).toBe(1);
    await expect(
      prisma.contractedService.create({
        data: {
          tenantId: TENANT_ID,
          space: SPACE,
          clientId: client.id,
          proposalId: proposal.id,
          serviceId: service.id,
          serviceName: "dup",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("outro tenant: a cobrança de outro tenant com o mesmo proposalId não conta nem vira próximo passo", async () => {
    const { resolveProposalNextStep } = await import(
      "./initial-charge-invoice"
    );
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(100)],
      status: "ACCEPTED",
    });
    await prisma.invoice.create({
      data: {
        tenantId: "outro-tenant-fix12",
        space: SPACE,
        type: "RECEIVABLE",
        description: "de outro tenant",
        amount: 10,
        dueDate: new Date(),
        proposalId: proposal.id,
        lineType: "SETUP",
        isInitialCharge: true,
        shareToken: randomUUID(),
      },
    });
    const step = await resolveProposalNextStep({
      id: proposal.id,
      tenantId: TENANT_ID,
      space: SPACE,
      status: "ACCEPTED",
      items: [oneTime(100)],
    });
    expect(step.kind).toBe("NONE");
    await prisma.invoice.deleteMany({
      where: { tenantId: "outro-tenant-fix12" },
    });
  });
});

describe("setup parcelado (plano v2): a cobrança respeita a versão aceita", () => {
  const byDue = (a: { dueDate: Date }, b: { dueDate: Date }) =>
    a.dueDate.getTime() - b.dueDate.getTime();

  it.each([
    [1, [900]],
    [2, [450, 450]],
    [3, [300, 300, 300]],
  ])(
    "avulso %ix: parcelas = setup, só a 1ª é inicial, replay/refresh não duplica",
    async (count, expected) => {
      const client = await createClient();
      const proposal = await createProposal({
        clientId: client.id,
        items: [oneTime(900)],
        commercialTerms: terms({}, 0),
        withVersion: true,
        setup: { count, cadence: 1 },
      });

      const result = await accept(proposal.shareToken as string, "boleto");
      await accept(proposal.shareToken as string, "boleto"); // refresh
      const { ensureAcceptedProposalArtifacts, getProposal } = await import(
        "./repository"
      );
      await ensureAcceptedProposalArtifacts(
        (await getProposal(proposal.id, SPACE))!,
        SPACE,
      ); // retry do reconciliador

      const invoices = (
        await prisma.invoice.findMany({ where: { proposalId: proposal.id } })
      ).sort(byDue);
      expect(invoices.map((i) => Number(i.amount))).toEqual(expected);
      expect(invoices.reduce((a, i) => a + Number(i.amount), 0)).toBeCloseTo(
        900,
        2,
      );
      expect(invoices.filter((i) => i.isInitialCharge)).toHaveLength(1);
      expect(invoices[0].isInitialCharge).toBe(true);
      for (const i of invoices) {
        expect(i.recurring).toBe(false);
        expect(i.recurringGroupId).toBeNull();
        expect(i.shareToken).toBeTruthy();
      }
      // O redirect e o e-mail são da 1ª parcela (a inicial); as demais ficam
      // para o ciclo normal de cobrança.
      expect(result.nextStep?.url).toBe(`/cobranca/${invoices[0].shareToken}`);
      expect(await emailRows(invoices[0].id)).toBe(1);
      if (count > 1) {
        expect(await emailRows(invoices[1].id)).toBe(0);
        const gap =
          (invoices[1].dueDate.getTime() - invoices[0].dueDate.getTime()) /
          86_400_000;
        expect(gap).toBeGreaterThan(20);
      }
    },
  );

  it("3x com resto de centavo: 33,34 + 33,33 + 33,33 (soma = setup)", async () => {
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(100)],
      commercialTerms: terms({}, 0),
      withVersion: true,
      setup: { count: 3, cadence: 1 },
    });
    await accept(proposal.shareToken as string, "boleto");
    const amounts = (
      await prisma.invoice.findMany({ where: { proposalId: proposal.id } })
    )
      .sort(byDue)
      .map((i) => Number(i.amount));
    expect(amounts).toEqual([33.34, 33.33, 33.33]);
  });

  it("setup parcelado + mensalidade (híbrido): parcelas do setup após a assinatura; mensalidade independente e cheia", async () => {
    const service = await createService();
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [recurring(500, 900, service.id)],
      total: 500,
      commercialTerms: terms({}, 0),
      withVersion: true,
      setup: { count: 2, cadence: 1 },
    });
    const accepted = await accept(proposal.shareToken as string, "boleto");
    expect(accepted.nextStep?.kind).toBe("SIGN_CONTRACT");
    expect(
      await prisma.invoice.count({ where: { proposalId: proposal.id } }),
    ).toBe(0);

    const contract = await prisma.contract.findFirstOrThrow({
      where: { proposalId: proposal.id },
    });
    const { signContractByShareToken } = await import(
      "@backend/lib/contratos/repository"
    );
    await signContractByShareToken(contract.shareToken as string, {
      ip: null,
      userAgent: null,
      signedByName: "Cliente Teste",
      signedByDocument: null,
    });

    const setups = (
      await prisma.invoice.findMany({
        where: { proposalId: proposal.id, lineType: "SETUP" },
      })
    ).sort(byDue);
    expect(setups.map((i) => Number(i.amount))).toEqual([450, 450]);
    expect(setups.map((i) => i.isInitialCharge)).toEqual([true, false]);
    const fees = await prisma.invoice.findMany({
      where: { proposalId: proposal.id, lineType: "RECURRING_FEE" },
    });
    expect(
      fees.every((f) => Number(f.amount) === 500 && !f.isInitialCharge),
    ).toBe(true);
    // D4: só a 1ª parcela (cobrança inicial) libera o serviço.
    await markPaid(setups[0].id, ESCOPO);
    expect(
      await prisma.contractedService.count({
        where: { contractId: contract.id },
      }),
    ).toBe(1);
  });

  it("entrada + setup parcelado: entrada agora, saldo em parcelas, total preservado", async () => {
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(1000)],
      commercialTerms: terms(
        {
          downPayment: {
            mode: "PERCENTAGE",
            percentBps: 5000,
            balanceDueDays: 30,
          },
        },
        0,
      ),
      withVersion: true,
      setup: { count: 2, cadence: 1 },
    });
    await accept(proposal.shareToken as string, "boleto");
    await accept(proposal.shareToken as string, "boleto");
    const invoices = (
      await prisma.invoice.findMany({ where: { proposalId: proposal.id } })
    ).sort(byDue);
    expect(invoices.map((i) => Number(i.amount))).toEqual([500, 250, 250]);
    expect(invoices.map((i) => i.isInitialCharge)).toEqual([
      true,
      false,
      false,
    ]);
    expect(invoices.reduce((a, i) => a + Number(i.amount), 0)).toBe(1000);
  });

  it("parcela duplicada no mesmo vencimento é barrada pelo banco; vencimento diferente passa", async () => {
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(100)],
      status: "ACCEPTED",
    });
    const base = {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      type: "RECEIVABLE" as const,
      description: "parcela",
      amount: 10,
      proposalId: proposal.id,
      lineType: "SETUP" as const,
      isInitialCharge: false,
    };
    await prisma.invoice.create({
      data: { ...base, dueDate: new Date("2027-01-10") },
    });
    await expect(
      prisma.invoice.create({
        data: { ...base, dueDate: new Date("2027-01-10") },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      prisma.invoice.create({
        data: { ...base, dueDate: new Date("2027-02-10") },
      }),
    ).resolves.toBeDefined();
  });
});

describe("desconto Pix na recorrência: só na ocorrência em que o Pix foi escolhido", () => {
  const byDue = (a: { dueDate: Date }, b: { dueDate: Date }) =>
    a.dueDate.getTime() - b.dueDate.getTime();

  async function signedRecurring(cadence: "MONTHLY" | "YEARLY") {
    const service = await createService();
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [recurring(800, null, service.id)],
      total: 800,
      commercialTerms: terms({}, 1000),
      withVersion: true,
      billingCadence: cadence,
    });
    await accept(proposal.shareToken as string, "pix");
    const contract = await prisma.contract.findFirstOrThrow({
      where: { proposalId: proposal.id },
    });
    const { signContractByShareToken } = await import(
      "@backend/lib/contratos/repository"
    );
    await signContractByShareToken(contract.shareToken as string, {
      ip: null,
      userAgent: null,
      signedByName: "Cliente Teste",
      signedByDocument: null,
    });
    return (
      await prisma.invoice.findMany({
        where: { proposalId: proposal.id, lineType: "RECURRING_FEE" },
      })
    ).sort(byDue);
  }

  it("mensal: 1ª ocorrência (Pix) com desconto e só-Pix; a 2ª e as demais voltam ao valor cheio e aceitam todos os métodos", async () => {
    const { resolveInvoiceAllowedMethods } = await import(
      "@backend/lib/cobranca/gate"
    );
    const fees = await signedRecurring("MONTHLY");
    expect(fees.length).toBeGreaterThan(1);
    expect(Number(fees[0].amount)).toBe(720);
    expect(fees[0].isInitialCharge).toBe(true);
    expect(fees.slice(1).every((f) => Number(f.amount) === 800)).toBe(true);
    expect(await resolveInvoiceAllowedMethods(fees[0].id)).toEqual(["pix"]);
    expect(await resolveInvoiceAllowedMethods(fees[1].id)).toEqual([
      "pix",
      "credit_card",
      "debit_card",
      "boleto",
    ]);
  });

  it("anual: a semente é a própria cauda — fica no valor cheio (sem vazar o desconto para o ano seguinte)", async () => {
    const { resolveInvoiceAllowedMethods } = await import(
      "@backend/lib/cobranca/gate"
    );
    const fees = await signedRecurring("YEARLY");
    expect(fees).toHaveLength(1);
    expect(Number(fees[0].amount)).toBe(800);
    expect(await resolveInvoiceAllowedMethods(fees[0].id)).toContain(
      "credit_card",
    );
  });
});

describe("desconto Pix desligado: Invoice e checkout seguem o snapshot aceito", () => {
  const off = () => terms({}, 500, false);

  it("12. flag false + 500 bps + Pix escolhido: Invoice no valor CHEIO e nenhum método restrito; refresh/retry não mudam a regra", async () => {
    const { resolveInvoiceAllowedMethods } = await import(
      "@backend/lib/cobranca/gate"
    );
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(50)],
      commercialTerms: off(),
      withVersion: true,
    });

    await accept(proposal.shareToken as string, "pix");
    await accept(proposal.shareToken as string, "pix"); // refresh
    const { ensureAcceptedProposalArtifacts, getProposal } = await import(
      "./repository"
    );
    await ensureAcceptedProposalArtifacts(
      (await getProposal(proposal.id, SPACE))!,
      SPACE,
    ); // retry

    const invoices = await prisma.invoice.findMany({
      where: { proposalId: proposal.id },
    });
    expect(invoices).toHaveLength(1);
    expect(Number(invoices[0].amount)).toBe(50);
    expect(await resolveInvoiceAllowedMethods(invoices[0].id)).toEqual([
      "pix",
      "credit_card",
      "debit_card",
      "boleto",
    ]);
  });

  it("12b. flag false + cartão/boleto: valor cheio; flag true + Pix: 47,50 e só Pix; flag true + cartão: cheio", async () => {
    const { resolveInvoiceAllowedMethods } = await import(
      "@backend/lib/cobranca/gate"
    );
    const client = await createClient();
    const make = (t: CommercialTermsV2) =>
      createProposal({
        clientId: client.id,
        items: [oneTime(50)],
        commercialTerms: t,
        withVersion: true,
      });
    const offCard = await make(off());
    const onPix = await make(terms({}, 500, true));
    const onCard = await make(terms({}, 500, true));
    await accept(offCard.shareToken as string, "credit_card");
    await accept(onPix.shareToken as string, "pix");
    await accept(onCard.shareToken as string, "credit_card");
    const amountOf = async (id: string) =>
      Number(
        (await prisma.invoice.findFirstOrThrow({ where: { proposalId: id } }))
          .amount,
      );
    expect(await amountOf(offCard.id)).toBe(50);
    expect(await amountOf(onPix.id)).toBe(47.5);
    expect(await amountOf(onCard.id)).toBe(50);
    const pixInvoice = await prisma.invoice.findFirstOrThrow({
      where: { proposalId: onPix.id },
    });
    expect(await resolveInvoiceAllowedMethods(pixInvoice.id)).toEqual(["pix"]);
  });

  it("14. proposta aceita: o snapshot congelado (versão aceita) continua igual e a regra não muda ao reler", async () => {
    const client = await createClient();
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(50)],
      commercialTerms: off(),
      withVersion: true,
    });
    const before = await prisma.proposalVersion.findFirstOrThrow({
      where: { proposalId: proposal.id },
    });
    await accept(proposal.shareToken as string, "pix");
    const after = await prisma.proposalVersion.findFirstOrThrow({
      where: { proposalId: proposal.id },
    });
    expect(after.snapshot).toEqual(before.snapshot);
    const stored = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(
      (stored.commercialTermsSnapshot as unknown as CommercialTermsV2)
        .paymentMethods.pix,
    ).toMatchObject({ discountEnabled: false, discountBps: 500 });
  });

  it("salvar com a caixa desligada normaliza o snapshot (discountEnabled=false, bps 0) e reabrir continua desligado", async () => {
    const { getProposal } = await import("./repository");
    const client = await createClient();
    // Normalização é da leitura (parseCommercialTermsV2): coberta no teste unitário
    // e aqui conferindo o DTO de uma proposta com bps residual.
    const proposal = await createProposal({
      clientId: client.id,
      items: [oneTime(50)],
      commercialTerms: off(),
    });
    const dto = await getProposal(proposal.id, SPACE);
    expect(dto?.commercialTermsSnapshot?.paymentMethods.pix).toEqual({
      enabled: true,
      discountEnabled: false,
      discountBps: 0,
    });
  });
});
