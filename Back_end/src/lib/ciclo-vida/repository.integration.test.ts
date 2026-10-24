/**
 * Integração do ciclo de vida (PR 4A) contra o Postgres de teste: Deal muda
 * sozinho, cobrança e e-mail saem uma vez, bloqueio correto, pagamento
 * (webhook duplicado e concorrente com o job) prevalece. Relógio injetado em
 * todo cálculo; SMTP sempre mockado.
 *
 * Usa o tenant/space reais (`leadforge`/`marketing`) porque o ciclo resolve o
 * pipeline "Aquisição Digital" por eles. Cria as etapas que faltarem (base
 * fresca de CI) sem nunca apagar Pipeline/PipelineStage compartilhados — o
 * mesmo cuidado de `leads.aquisicao-digital.integration.test.ts`.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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
vi.mock("@backend/lib/tenant/context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/tenant/context")>();
  return {
    ...actual,
    getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
  };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...real,
    sendEmail: vi.fn().mockResolvedValue({ success: true, messageId: "m" }),
  };
});
// Pontos de falha simulados (implementação real por padrão): o enfileiramento
// dentro da transação e o envio logo depois do commit.
vi.mock("@backend/lib/email/delivery-queue", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/delivery-queue")>();
  return { ...real, enqueueEmailDelivery: vi.fn(real.enqueueEmailDelivery) };
});
vi.mock("@backend/lib/email/business-hours-sweep", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@backend/lib/email/business-hours-sweep")
    >();
  return {
    ...real,
    processEmailDeliveryById: vi.fn(real.processEmailDeliveryById),
  };
});

import type { Deal } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import { moveDeal } from "@backend/lib/crm/repository";
import {
  afterInvoiceSettled,
  runBillingCycle,
} from "@backend/lib/cobranca/repository";
import {
  processEmailDeliveryById,
  revalidateStillValid,
} from "@backend/lib/email/business-hours-sweep";
import { enqueueEmailDelivery } from "@backend/lib/email/delivery-queue";
import { sendEmail } from "@backend/lib/email/sender";
import { reevaluateClientBillingBlock } from "@backend/lib/clientes/blocking";
import { computeCustomerLifecycleState } from "./status";
import {
  reconcileDealLifecycle,
  recomputeCustomerLifecycleForClient,
  resolveLifecyclePipeline,
  startCustomerTrial,
  type LifecycleContext,
} from "./repository";
import { LIFECYCLE_MANUAL_MOVE_MESSAGE } from "./crm-guard";
import { LIFECYCLE_PIPELINE_STAGES } from "./types";

const TENANT = "leadforge";
const SPACE = "marketing" as const;
const TZ = "America/Sao_Paulo";
const DAY = 86_400_000;
/** Terça-feira, 14h em São Paulo — dentro do horário comercial padrão. */
const T0 = new Date("2026-10-20T17:00:00Z");
/** Meio-dia em São Paulo do dia dado. */
const noon = (day: string) => new Date(`${day}T15:00:00Z`);

const created = {
  clientIds: [] as string[],
  dealIds: [] as string[],
};

beforeAll(async () => {
  requireTestDatabaseUrl();
  // Base fresca: garante "Aquisição Digital" com as 8 etapas do ciclo.
  const trial = await findUniqueActiveStageBySlug(
    TENANT,
    SPACE,
    "teste_7_dias",
  );
  const pipelineId =
    trial?.pipelineId ??
    (
      await prisma.pipeline.create({
        data: {
          tenantId: TENANT,
          space: SPACE,
          name: "Aquisição Digital",
          isDefault: false,
          order: 99,
        },
      })
    ).id;
  for (const stage of LIFECYCLE_PIPELINE_STAGES) {
    const exists = await prisma.pipelineStage.findFirst({
      where: { pipelineId, slug: stage.slug },
    });
    if (!exists) {
      await prisma.pipelineStage.create({
        data: {
          pipelineId,
          name: stage.name,
          slug: stage.slug,
          category: stage.category,
          order: stage.order,
        },
      });
    }
  }
});

afterEach(async () => {
  const { clientIds, dealIds } = created;
  const invoiceIds = (
    await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((inv) => inv.id);
  await prisma.emailDeliveryQueue.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [{ dealId: { in: dealIds } }, { invoiceId: { in: invoiceIds } }],
    },
  });
  await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  await prisma.contract.deleteMany({ where: { clientId: { in: clientIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  created.clientIds.length = 0;
  created.dealIds.length = 0;
});

async function context(now: Date): Promise<LifecycleContext> {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  if (!pipeline) throw new Error("pipeline do ciclo ausente no banco de teste");
  return { tenantId: TENANT, space: SPACE, now, timeZone: TZ, pipeline };
}

async function stageId(slug: string): Promise<string> {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  return pipeline!.stageBySlug.get(slug)!.id;
}

/** Cliente + negócio em "Teste 7 dias", teste terminando em `trialEndsAt`. */
async function trialFixture(
  trialEndsAt: Date,
  opts: {
    estimatedValue?: number | null;
    tenantId?: string;
    bolten?: boolean;
  } = {},
) {
  const suffix = randomUUID();
  const tenantId = opts.tenantId ?? TENANT;
  const client = await prisma.client.create({
    data: {
      tenantId,
      space: SPACE,
      companyName: `Cliente Ciclo ${suffix}`,
      email: `ciclo-${suffix}@example.com`,
      status: "LEAD",
    },
  });
  created.clientIds.push(client.id);
  const trialStage = await stageId("teste_7_dias");
  const pipeline = await resolveLifecyclePipeline(SPACE);
  const deal = await prisma.deal.create({
    data: {
      tenantId,
      space: SPACE,
      title: `Teste ${suffix}`,
      clientId: client.id,
      pipelineId: pipeline!.pipelineId,
      stageId: trialStage,
      stage: "NEGOTIATION",
      estimatedValue:
        opts.estimatedValue === undefined ? 197 : opts.estimatedValue,
      trialStartedAt: new Date(trialEndsAt.getTime() - 7 * DAY),
      trialEndsAt,
    },
  });
  created.dealIds.push(deal.id);
  if (opts.bolten) {
    await prisma.clientIntegration.create({
      data: {
        tenantId,
        space: SPACE,
        clientId: client.id,
        platform: "BOLTEN",
        externalId: randomUUID(),
        status: "CONNECTED",
      },
    });
  }
  return { client, deal };
}

async function slugOf(deal: Pick<Deal, "id">): Promise<string | undefined> {
  const row = await prisma.deal.findUniqueOrThrow({
    where: { id: deal.id },
    select: { pipelineStage: { select: { slug: true } } },
  });
  return row.pipelineStage?.slug;
}

async function events(dealId: string, type: string) {
  return prisma.commercialFlowEvent.findMany({
    where: { dealId, type },
    orderBy: { createdAt: "asc" },
  });
}

async function emailRows(dealId: string, state: string) {
  return prisma.emailDeliveryQueue.findMany({
    where: { idempotencyKey: { startsWith: `lifecycle:${dealId}:${state}:` } },
  });
}

async function settle(invoiceId: string, paidAt: Date) {
  const inv = await prisma.invoice.update({
    where: { id: invoiceId },
    data: { status: "PAID", paidAt },
  });
  return () =>
    afterInvoiceSettled(
      {
        id: inv.id,
        tenantId: inv.tenantId,
        space: inv.space,
        clientId: inv.clientId,
        proposalId: inv.proposalId,
        dueDate: inv.dueDate,
      },
      paidAt,
    );
}

describe("fim do teste", () => {
  it("gera UMA cobrança, move para Aguardando pagamento e avisa uma vez — mesmo com duas execuções simultâneas", async () => {
    // Fim do teste: 20/10 13h em SP → vencimento em 3 dias, 23/10.
    const { client, deal } = await trialFixture(
      new Date("2026-10-20T16:00:00Z"),
    );
    const ctx = await context(T0);

    const results = await Promise.all([
      reconcileDealLifecycle(deal.id, ctx),
      reconcileDealLifecycle(deal.id, ctx),
    ]);
    expect(results.filter((r) => r.transitioned)).toHaveLength(1);

    const invoices = await prisma.invoice.findMany({
      where: { clientId: client.id },
    });
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({
      tenantId: TENANT,
      space: SPACE,
      type: "RECEIVABLE",
      status: "PENDING",
      recurring: false,
    });
    expect(Number(invoices[0].amount)).toBe(197);
    expect(invoices[0].dueDate.toISOString().slice(0, 10)).toBe("2026-10-23");
    // O aviso de fim de teste é a cobrança: o ciclo de cobrança não reenvia.
    expect(invoices[0].chargeSentAt).not.toBeNull();

    expect(await slugOf(deal)).toBe("aguardando_pagamento");
    expect(await events(deal.id, "lifecycle.charge_created")).toHaveLength(1);
    const transitions = await events(deal.id, "lifecycle.state_changed");
    expect(transitions).toHaveLength(1);
    expect(transitions[0].metadata).toMatchObject({
      from: "TRIAL",
      to: "AWAITING_PAYMENT",
    });
    expect(await emailRows(deal.id, "AWAITING_PAYMENT")).toHaveLength(1);
    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.nextAction).toContain("23/10/2026");

    // Reexecução sem fato novo: nada muda, nada reenvia.
    const again = await reconcileDealLifecycle(deal.id, await context(T0));
    expect(again.transitioned).toBe(false);
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      1,
    );
    expect(await events(deal.id, "lifecycle.state_changed")).toHaveLength(1);
    expect(await emailRows(deal.id, "AWAITING_PAYMENT")).toHaveLength(1);
  });

  it("teste expirado antes da automação: aguardando, sem cobrança nem e-mail, com próxima ação para a equipe", async () => {
    const { client, deal } = await trialFixture(
      new Date(T0.getTime() - 10 * DAY),
    );

    const r = await reconcileDealLifecycle(deal.id, await context(T0));

    expect(r).toMatchObject({ to: "AWAITING_PAYMENT", transitioned: true });
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      0,
    );
    expect(await emailRows(deal.id, "AWAITING_PAYMENT")).toHaveLength(0);
    const after = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(after.nextAction).toContain("combinar a cobrança");
  });

  it("negócio sem valor: não cobra zero — aguardando, sem e-mail", async () => {
    const { client, deal } = await trialFixture(
      new Date("2026-10-20T16:00:00Z"),
      { estimatedValue: null },
    );

    await reconcileDealLifecycle(deal.id, await context(T0));

    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      0,
    );
    expect(await emailRows(deal.id, "AWAITING_PAYMENT")).toHaveLength(0);
    expect(await slugOf(deal)).toBe("aguardando_pagamento");
  });

  it("cobrança cancelada pela equipe não é recriada nem escala", async () => {
    const { client, deal } = await trialFixture(
      new Date("2026-10-20T16:00:00Z"),
    );
    await reconcileDealLifecycle(deal.id, await context(T0));
    await prisma.invoice.updateMany({
      where: { clientId: client.id },
      data: { status: "CANCELLED", cancelledAt: T0 },
    });

    const r = await reconcileDealLifecycle(
      deal.id,
      await context(noon("2026-10-30")),
    );

    expect(r.transitioned).toBe(false);
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      1,
    );
    expect(await slugOf(deal)).toBe("aguardando_pagamento");
  });
});

describe("cliente novo sem pagamento → somente leitura → suspenso → pagamento", () => {
  it("D+1 limita, D+3 suspende e bloqueia; webhook duplicado reativa, solta o bloqueio e avisa uma vez", async () => {
    const { client, deal } = await trialFixture(
      new Date("2026-10-20T16:00:00Z"),
      { bolten: true },
    );
    await reconcileDealLifecycle(deal.id, await context(T0)); // vence 23/10

    await reconcileDealLifecycle(deal.id, await context(noon("2026-10-24")));
    expect(await slugOf(deal)).toBe("somente_leitura");
    expect(
      (await prisma.client.findUniqueOrThrow({ where: { id: client.id } }))
        .billingBlocked,
    ).toBe(false);

    await reconcileDealLifecycle(deal.id, await context(noon("2026-10-26")));
    expect(await slugOf(deal)).toBe("suspenso");
    const blocked = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(blocked.billingBlocked).toBe(true);
    expect(blocked.billingBlockedAt).not.toBeNull();
    expect(await events(deal.id, "lifecycle.bolten_action_required")).toEqual([
      expect.objectContaining({
        metadata: expect.objectContaining({ action: "DEACTIVATE_PROJECT" }),
      }),
    ]);
    expect(await emailRows(deal.id, "SUSPENDED")).toHaveLength(1);

    // Pagamento confirmado — o webhook chega duas vezes.
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { clientId: client.id },
    });
    const replay = await settle(invoice.id, noon("2026-10-26"));
    await replay();
    await replay();

    expect(await slugOf(deal)).toBe("ativo");
    expect(
      (await prisma.client.findUniqueOrThrow({ where: { id: client.id } }))
        .billingBlocked,
    ).toBe(false);
    const toActive = (await events(deal.id, "lifecycle.state_changed")).filter(
      (e) => (e.metadata as { to?: string }).to === "ACTIVE",
    );
    expect(toActive).toHaveLength(1);
    expect(await emailRows(deal.id, "ACTIVE")).toHaveLength(1);
    const bolten = await events(deal.id, "lifecycle.bolten_action_required");
    expect(
      bolten.map((e) => (e.metadata as { action: string }).action),
    ).toEqual(["DEACTIVATE_PROJECT", "REACTIVATE_PROJECT"]);
    const won = await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(won.stage).toBe("WON");
    expect(won.wonAt).not.toBeNull();
  });

  it("pagamento concorrente com o job de suspensão: o pagamento prevalece", async () => {
    const { client, deal } = await trialFixture(
      new Date("2026-10-20T16:00:00Z"),
    );
    await reconcileDealLifecycle(deal.id, await context(T0));
    await reconcileDealLifecycle(deal.id, await context(noon("2026-10-24")));
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { clientId: client.id },
    });

    const webhook = await settle(invoice.id, noon("2026-10-26"));
    await Promise.all([
      webhook(),
      reconcileDealLifecycle(deal.id, await context(noon("2026-10-26"))),
    ]);

    expect(await slugOf(deal)).toBe("ativo");
    expect(
      (await prisma.client.findUniqueOrThrow({ where: { id: client.id } }))
        .billingBlocked,
    ).toBe(false);
    const toActive = (await events(deal.id, "lifecycle.state_changed")).filter(
      (e) => (e.metadata as { to?: string }).to === "ACTIVE",
    );
    expect(toActive).toHaveLength(1);
  });

  it("aviso velho não sai: e-mail de suspensão enfileirado é cancelado se o cliente já pagou", async () => {
    const { client, deal } = await trialFixture(
      new Date("2026-10-20T16:00:00Z"),
    );
    await reconcileDealLifecycle(deal.id, await context(T0));
    await reconcileDealLifecycle(deal.id, await context(noon("2026-10-26")));
    const suspended = await stageId("suspenso");
    const payload = {
      subject: "x",
      revalidate: {
        kind: "deal_lifecycle_stage" as const,
        dealId: deal.id,
        stageId: suspended,
      },
    };
    expect(await revalidateStillValid(payload)).toEqual({ ok: true });

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { clientId: client.id },
    });
    await (
      await settle(invoice.id, noon("2026-10-27"))
    )();

    expect(await revalidateStillValid(payload)).toEqual({
      ok: false,
      reason: "lifecycle_stage_changed",
    });
  });
});

describe("cliente que já pagou", () => {
  it("mensalidade vencida: carência sem bloqueio; regularização volta a ativo", async () => {
    const { client, deal } = await trialFixture(
      new Date("2026-10-01T16:00:00Z"),
    );
    await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        type: "RECEIVABLE",
        description: "1ª mensalidade",
        amount: 197,
        dueDate: new Date("2026-10-04T00:00:00Z"),
        status: "PAID",
        paidAt: noon("2026-10-03"),
      },
    });
    await reconcileDealLifecycle(deal.id, await context(noon("2026-10-05")));
    expect(await slugOf(deal)).toBe("ativo");

    const monthly = await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        type: "RECEIVABLE",
        description: "2ª mensalidade",
        amount: 197,
        dueDate: new Date("2026-11-04T00:00:00Z"),
      },
    });
    await reconcileDealLifecycle(deal.id, await context(noon("2026-11-06")));
    expect(await slugOf(deal)).toBe("carencia");
    expect(
      (await prisma.client.findUniqueOrThrow({ where: { id: client.id } }))
        .billingBlocked,
    ).toBe(false);
    expect(await emailRows(deal.id, "GRACE_PERIOD")).toHaveLength(1);

    await (
      await settle(monthly.id, noon("2026-11-07"))
    )();
    expect(await slugOf(deal)).toBe("ativo");
    // Voltar a ativo não é venda nova.
    const row = await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(row.wonAt?.toISOString()).toBe(noon("2026-10-05").toISOString());
  });
});

describe("cancelamento e isolamento", () => {
  it("contrato cancelado encerra a assinatura: card em Cancelado", async () => {
    const { client, deal } = await trialFixture(
      new Date("2026-10-20T16:00:00Z"),
    );
    await prisma.contract.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        title: "Contrato cancelado",
        duration: "MONTHLY",
        startDate: noon("2026-10-01"),
        endDate: noon("2026-11-01"),
        content: "Contrato de teste",
        status: "CANCELLED",
      },
    });

    const r = await reconcileDealLifecycle(deal.id, await context(T0));

    expect(r).toMatchObject({ to: "CANCELLED", transitioned: true });
    const row = await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(row.stage).toBe("LOST");
    expect(row.lostAt).not.toBeNull();
    expect(await emailRows(deal.id, "CANCELLED")).toHaveLength(1);
  });

  it("negócio de outro tenant: o ciclo do tenant LeadForge não toca", async () => {
    const { deal } = await trialFixture(new Date("2026-10-20T16:00:00Z"), {
      tenantId: `outro-${randomUUID()}`,
    });

    const r = await reconcileDealLifecycle(deal.id, await context(T0));

    expect(r.transitioned).toBe(false);
    expect(await slugOf(deal)).toBe("teste_7_dias");
    expect(
      await recomputeCustomerLifecycleForClient({
        tenantId: "outro",
        space: SPACE,
        clientId: deal.clientId!,
      }),
    ).toEqual([]);
  });
});

describe("CRM não é a fonte da verdade", () => {
  it("arrastar o card para ou de uma etapa do ciclo é recusado", async () => {
    const { deal } = await trialFixture(new Date("2026-10-25T16:00:00Z"));

    await expect(
      moveDeal(deal.id, await stageId("aguardando_pagamento"), 0),
    ).rejects.toThrow(LIFECYCLE_MANUAL_MOVE_MESSAGE);
    await expect(
      moveDeal(deal.id, await stageId("checkout_iniciado"), 0),
    ).rejects.toThrow(LIFECYCLE_MANUAL_MOVE_MESSAGE);
    // "Ativo" é Ganho: a trava existente do Ganho já recusa antes.
    await expect(
      moveDeal(deal.id, await stageId("ativo"), 0),
    ).rejects.toThrow();
    expect(await slugOf(deal)).toBe("teste_7_dias");
  });

  it("desvio na etapa é corrigido pelo job para o estado real, sem e-mail", async () => {
    const { deal } = await trialFixture(new Date("2026-10-25T16:00:00Z"));
    await prisma.deal.update({
      where: { id: deal.id },
      data: { stageId: await stageId("ativo"), stage: "WON" },
    });

    const r = await reconcileDealLifecycle(deal.id, await context(T0));

    expect(r).toMatchObject({
      from: "ACTIVE",
      to: "TRIAL",
      transitioned: true,
    });
    expect(await slugOf(deal)).toBe("teste_7_dias");
    expect(await emailRows(deal.id, "TRIAL")).toHaveLength(0);
  });
});

describe("início do teste", () => {
  it("boas-vindas saem uma vez, mesmo chamado duas vezes", async () => {
    const { deal } = await trialFixture(new Date("2026-10-27T16:00:00Z"));

    await startCustomerTrial(deal.id, { now: T0 });
    await startCustomerTrial(deal.id, { now: T0 });

    expect(await events(deal.id, "lifecycle.trial_started")).toHaveLength(1);
    expect(await emailRows(deal.id, "TRIAL")).toHaveLength(1);
  });
});

describe("garantia de entrega do e-mail da transição", () => {
  it("processo cai depois do commit (antes do envio): o e-mail já está na fila, a varredura seguinte envia e nunca duplica", async () => {
    const { deal } = await trialFixture(new Date("2026-10-20T16:00:00Z"));
    vi.mocked(sendEmail).mockClear();
    vi.mocked(processEmailDeliveryById).mockRejectedValueOnce(
      new Error("processo caiu"),
    );

    const r = await reconcileDealLifecycle(deal.id, await context(T0));

    // A transição aconteceu e o aviso dela está na fila, esperando.
    expect(r).toMatchObject({ to: "AWAITING_PAYMENT", transitioned: true });
    expect(r.email).toBe("queued");
    const rows = await emailRows(deal.id, "AWAITING_PAYMENT");
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("WAITING");
    expect(sendEmail).not.toHaveBeenCalled();

    // Execução seguinte da varredura da fila: envia uma vez.
    expect(await processEmailDeliveryById(rows[0].id, T0)).toBe("sent");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    // De novo: nada sai outra vez, e o job não recria o aviso.
    expect(await processEmailDeliveryById(rows[0].id, T0)).toBe("skipped");
    await reconcileDealLifecycle(deal.id, await context(T0));
    expect(await emailRows(deal.id, "AWAITING_PAYMENT")).toHaveLength(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("falha DENTRO da transação: o estado não muda sem o e-mail; a execução seguinte faz os dois, uma vez", async () => {
    const { client, deal } = await trialFixture(
      new Date("2026-10-20T16:00:00Z"),
    );
    vi.mocked(enqueueEmailDelivery).mockRejectedValueOnce(
      new Error("fila indisponível"),
    );

    await expect(
      reconcileDealLifecycle(deal.id, await context(T0)),
    ).rejects.toThrow("fila indisponível");

    // Nada da transição ficou: etapa, evento e fila voltaram juntos.
    expect(await slugOf(deal)).toBe("teste_7_dias");
    expect(await events(deal.id, "lifecycle.state_changed")).toHaveLength(0);
    expect(await emailRows(deal.id, "AWAITING_PAYMENT")).toHaveLength(0);
    // A 1ª fatura nasce fora da transação e fica — com o seu marco.
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      1,
    );
    expect(await events(deal.id, "lifecycle.charge_created")).toHaveLength(1);

    const retry = await reconcileDealLifecycle(deal.id, await context(T0));

    expect(retry).toMatchObject({ to: "AWAITING_PAYMENT", transitioned: true });
    expect(await slugOf(deal)).toBe("aguardando_pagamento");
    expect(await events(deal.id, "lifecycle.state_changed")).toHaveLength(1);
    expect(await emailRows(deal.id, "AWAITING_PAYMENT")).toHaveLength(1);
    // Sem fatura nova por cima da que ficou.
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      1,
    );
  });
});

describe("mesmo dia de referência no ciclo e no desbloqueio", () => {
  async function blockedWithInvoiceDue(day: string) {
    const { client } = await trialFixture(new Date("2026-10-01T16:00:00Z"));
    await prisma.client.update({
      where: { id: client.id },
      data: { billingBlocked: true, billingBlockedAt: noon("2026-10-15") },
    });
    await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        type: "RECEIVABLE",
        description: "Mensalidade",
        amount: 197,
        dueDate: new Date(`${day}T00:00:00Z`),
      },
    });
    return client;
  }

  it("20/10 às 22h30 em São Paulo (já 21/10 em UTC): a fatura que vence 20/10 ainda não está vencida — desbloqueia, e o ciclo concorda", async () => {
    const client = await blockedWithInvoiceDue("2026-10-20");
    const lateEvening = new Date("2026-10-21T01:30:00Z");

    await reevaluateClientBillingBlock(client.id, { now: lateEvening });

    expect(
      (await prisma.client.findUniqueOrThrow({ where: { id: client.id } }))
        .billingBlocked,
    ).toBe(false);
    expect(
      computeCustomerLifecycleState({
        now: lateEvening,
        timeZone: TZ,
        trialEndsAt: null,
        clientCancelled: false,
        contractsCancelled: false,
        dealLostAt: null,
        invoices: [
          {
            status: "PAID",
            dueDate: new Date("2026-09-20T00:00:00Z"),
            paidAt: noon("2026-09-20"),
          },
          {
            status: "PENDING",
            dueDate: new Date("2026-10-20T00:00:00Z"),
            paidAt: null,
          },
        ],
      }),
    ).toBe("ACTIVE");
  });

  it("21/10 às 00h30 em São Paulo: a mesma fatura já está vencida — o bloqueio fica, e o ciclo entra em carência", async () => {
    const client = await blockedWithInvoiceDue("2026-10-20");
    const afterMidnight = new Date("2026-10-21T03:30:00Z");

    await reevaluateClientBillingBlock(client.id, { now: afterMidnight });

    expect(
      (await prisma.client.findUniqueOrThrow({ where: { id: client.id } }))
        .billingBlocked,
    ).toBe(true);
    expect(
      computeCustomerLifecycleState({
        now: afterMidnight,
        timeZone: TZ,
        trialEndsAt: null,
        clientCancelled: false,
        contractsCancelled: false,
        dealLostAt: null,
        invoices: [
          {
            status: "PAID",
            dueDate: new Date("2026-09-20T00:00:00Z"),
            paidAt: noon("2026-09-20"),
          },
          {
            status: "PENDING",
            dueDate: new Date("2026-10-20T00:00:00Z"),
            paidAt: null,
          },
        ],
      }),
    ).toBe("GRACE_PERIOD");
  });
});

describe("agendador fora do ar", () => {
  it("teste NOVO + agendador fora 5 dias: ao voltar gera a 1ª cobrança uma vez, vencendo 3 dias depois da emissão", async () => {
    const trialEndsAt = new Date(T0.getTime() - 5 * DAY);
    const { client, deal } = await trialFixture(trialEndsAt);
    // Teste iniciado pelo ciclo novo: grava o marco lifecycle.trial_started.
    await startCustomerTrial(deal.id, {
      now: new Date(trialEndsAt.getTime() - 7 * DAY),
    });
    expect(await events(deal.id, "lifecycle.trial_started")).toHaveLength(1);

    const r = await reconcileDealLifecycle(deal.id, await context(T0));
    await reconcileDealLifecycle(deal.id, await context(T0));
    await reconcileDealLifecycle(deal.id, await context(noon("2026-10-21")));

    expect(r).toMatchObject({ to: "AWAITING_PAYMENT", transitioned: true });
    const invoices = await prisma.invoice.findMany({
      where: { clientId: client.id },
    });
    expect(invoices).toHaveLength(1);
    // Fim do teste em 15/10; emitida em 20/10 → vence 23/10, não 18/10
    // (nunca nasce vencida).
    expect(invoices[0].dueDate.toISOString().slice(0, 10)).toBe("2026-10-23");
    expect(await slugOf(deal)).toBe("aguardando_pagamento");
    expect(await events(deal.id, "lifecycle.charge_created")).toHaveLength(1);
    expect(await events(deal.id, "lifecycle.state_changed")).toHaveLength(1);
    expect(await emailRows(deal.id, "AWAITING_PAYMENT")).toHaveLength(1);
  });

  it("teste LEGADO (sem o marco do ciclo) vencido além da janela: não gera cobrança retroativa", async () => {
    const { client, deal } = await trialFixture(
      new Date(T0.getTime() - 5 * DAY),
    );

    const r = await reconcileDealLifecycle(deal.id, await context(T0));

    expect(r).toMatchObject({ to: "AWAITING_PAYMENT", transitioned: true });
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      0,
    );
    expect(await emailRows(deal.id, "AWAITING_PAYMENT")).toHaveLength(0);
  });

  it("pagamento durante o outage: não gera cobrança, vai direto para ativo", async () => {
    const trialEndsAt = new Date(T0.getTime() - 5 * DAY);
    const { client, deal } = await trialFixture(trialEndsAt);
    await startCustomerTrial(deal.id, {
      now: new Date(trialEndsAt.getTime() - 7 * DAY),
    });
    await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        type: "RECEIVABLE",
        description: "Mensalidade paga pela equipe",
        amount: 197,
        dueDate: new Date("2026-10-17T00:00:00Z"),
        status: "PAID",
        paidAt: noon("2026-10-16"),
      },
    });

    const r = await reconcileDealLifecycle(deal.id, await context(T0));

    expect(r).toMatchObject({ to: "ACTIVE", transitioned: true });
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      1,
    );
    expect(await events(deal.id, "lifecycle.charge_created")).toHaveLength(0);
  });
});

describe("a 1ª cobrança nunca fica sem aviso", () => {
  async function queueRow(id: string) {
    return prisma.emailDeliveryQueue.findUniqueOrThrow({ where: { id } });
  }

  it("e-mail de fim de teste morre (FAILED): o ciclo de cobrança espera enquanto ele está na fila e assume depois — uma única cobrança válida", async () => {
    // Relógio real: o ciclo de cobrança (cron `cobrancas`) usa a data de hoje.
    const now = new Date();
    const { client, deal } = await trialFixture(
      new Date(now.getTime() - 60 * 60_000),
    );
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "smtp indisponível",
    });
    try {
      await reconcileDealLifecycle(deal.id, await context(now));
      const invoice = await prisma.invoice.findFirstOrThrow({
        where: { clientId: client.id },
      });
      const [lifecycleRow] = await emailRows(deal.id, "AWAITING_PAYMENT");
      expect(lifecycleRow).toBeDefined();
      expect(invoice.chargeSentAt).toBeNull();

      // Aviso do ciclo ainda na fila: a cobrança genérica NÃO entra por cima.
      await runBillingCycle(SPACE);
      const genericKey = `billing.charge_issued:${invoice.id}`;
      expect(
        await prisma.emailDeliveryQueue.count({
          where: { idempotencyKey: genericKey },
        }),
      ).toBe(0);

      // O SMTP segue falhando até a fila desistir (5 tentativas → FAILED).
      for (let i = 0; i < 12; i++) {
        const row = await queueRow(lifecycleRow.id);
        if (row.status === "FAILED") break;
        await processEmailDeliveryById(
          row.id,
          new Date(row.scheduledFor.getTime() + 60_000),
        );
      }
      expect((await queueRow(lifecycleRow.id)).status).toBe("FAILED");
      expect(
        (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
          .chargeSentAt,
      ).toBeNull();

      // Próxima rodada do ciclo de cobrança: assume a fatura, uma vez só.
      vi.mocked(sendEmail).mockResolvedValue({ success: true, messageId: "m" });
      await runBillingCycle(SPACE);
      await runBillingCycle(SPACE);
      const generic = await prisma.emailDeliveryQueue.findMany({
        where: { idempotencyKey: genericKey },
      });
      expect(generic).toHaveLength(1);
      expect(["WAITING", "SENT"]).toContain(generic[0].status);
    } finally {
      vi.mocked(sendEmail).mockResolvedValue({ success: true, messageId: "m" });
      await prisma.emailDeliveryQueue.deleteMany({
        where: {
          idempotencyKey: { startsWith: "billing.charge_issued:" },
          clientId: { in: created.clientIds },
        },
      });
    }
  });

  it("pagamento confirmado cancela o aviso de fim de teste ainda na fila — mesmo sem o recálculo do ciclo", async () => {
    const { client, deal } = await trialFixture(
      new Date("2026-10-20T16:00:00Z"),
    );
    vi.mocked(processEmailDeliveryById).mockRejectedValueOnce(
      new Error("processo caiu"),
    );
    await reconcileDealLifecycle(deal.id, await context(T0));
    const [row] = await emailRows(deal.id, "AWAITING_PAYMENT");
    expect(row.status).toBe("WAITING");

    // Baixa direto na fatura (sem passar pelo recálculo do ciclo): a etapa
    // ainda é "Aguardando pagamento", mas a fatura já não está pendente.
    await prisma.invoice.updateMany({
      where: { clientId: client.id },
      data: { status: "PAID", paidAt: T0 },
    });

    expect(await processEmailDeliveryById(row.id, T0)).toBe("cancelled");
    expect((await queueRow(row.id)).status).toBe("CANCELLED");
  });
});
