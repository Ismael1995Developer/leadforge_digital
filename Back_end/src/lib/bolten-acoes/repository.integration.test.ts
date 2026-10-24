/**
 * Ações manuais na Bolten (PR 4B.1) contra o Postgres de teste, dirigidas pelo
 * ciclo de vida de verdade (`reconcileDealLifecycle`): a fila converge para o
 * que o estado do cliente exige, sob concorrência, troca de vínculo e
 * isolamento de tenant/espaço. Relógio injetado; SMTP sempre mockado; NENHUMA
 * chamada à Bolten (o módulo nem importa o adapter).
 *
 * A confirmação pelo operador é do PR 4B.2 — aqui ela é simulada gravando
 * `APPLIED` direto no banco (`confirm`), que é exatamente o que ela fará.
 *
 * Usa o tenant/space reais (`leadforge`/`marketing`), como o teste do ciclo:
 * é por eles que o pipeline "Aquisição Digital" é resolvido.
 */

import { randomUUID } from "crypto";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/auth-guard", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/auth-guard")>();
  return { ...actual, requireAdmin: vi.fn() };
});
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
// Ponto de falha simulado (implementação real por padrão): a sync chamada
// pelo ciclo de vida.
vi.mock("@backend/lib/bolten-acoes/repository", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@backend/lib/bolten-acoes/repository")
    >();
  return { ...real, syncBoltenAction: vi.fn(real.syncBoltenAction) };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...real,
    sendEmail: vi.fn().mockResolvedValue({ success: true, messageId: "m" }),
  };
});

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { ForbiddenError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { GET as previewRoute } from "@/app/api/painel/bolten-acoes/previsao/route";
import { afterInvoiceSettled } from "@backend/lib/cobranca/repository";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import {
  reconcileDealLifecycle,
  resolveLifecyclePipeline,
  type LifecycleContext,
} from "@backend/lib/ciclo-vida/repository";
import { LIFECYCLE_PIPELINE_STAGES } from "@backend/lib/ciclo-vida/types";
import { setBoltenProjectActionsEnabledForTest } from "./flag";
import {
  acquireBoltenProjectLock,
  cancelBoltenActionsOutsideLifecycle,
  listBoltenOffPeriods,
  syncBoltenAction,
} from "./repository";
import { previewBoltenActionRollout } from "./rollout";

// Cada teste aqui monta cliente, negócio e faturas e roda reconciliações que
// se serializam por advisory lock; no runner do CI (mais lento) o limite
// padrão de 5 s fica apertado. O teto é folga de infraestrutura.
//
// ATENÇÃO ao pool: o runner tem `connection_limit = 3` e cada reconciliação
// segura uma conexão na transação + uma consulta aninhada por outra. Mais de
// DUAS reconciliações simultâneas esgotam o pool (timeout, não bug do código).
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing" as const;
const TZ = "America/Sao_Paulo";
const DAY = 86_400_000;
/** Fim do teste grátis de todo cliente destes testes. */
const TRIAL_END = new Date("2026-10-20T16:00:00Z");
/** Logo depois do fim do teste: nasce a 1ª cobrança, que vence em 23/10. */
const T0 = new Date("2026-10-20T17:00:00Z");
const noon = (day: string) => new Date(`${day}T15:00:00Z`);
/** Cliente novo sem pagar: suspenso a partir de D+3 do vencimento (23/10). */
const SUSPENDED_AT = noon("2026-10-26");

const created = {
  clientIds: [] as string[],
  dealIds: [] as string[],
};

beforeAll(async () => {
  requireTestDatabaseUrl();
  // Base fresca: garante "Aquisição Digital" com as etapas do ciclo — sem
  // nunca apagar Pipeline/PipelineStage compartilhados.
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

beforeEach(() => {
  setBoltenProjectActionsEnabledForTest(true);
});

afterEach(async () => {
  setBoltenProjectActionsEnabledForTest(undefined);
  vi.mocked(requireAdmin).mockReset();
  const { clientIds, dealIds } = created;
  const invoiceIds = (
    await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((inv) => inv.id);
  await prisma.boltenProjectAction.deleteMany({
    where: { clientId: { in: clientIds } },
  });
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

const projectId = () => `proj-${randomUUID()}`;

async function link(clientId: string, externalId = projectId()) {
  const row = await prisma.clientIntegration.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId,
      platform: "BOLTEN",
      externalId,
      externalName: "Projeto de teste",
      status: "CONNECTED",
    },
  });
  return { integrationId: row.id, externalProjectId: externalId };
}

/** Negócio em "Teste 7 dias" para um cliente já existente. */
async function dealFor(clientId: string) {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `Teste ${randomUUID()}`,
      clientId,
      pipelineId: pipeline!.pipelineId,
      stageId: pipeline!.stageBySlug.get("teste_7_dias")!.id,
      stage: "NEGOTIATION",
      estimatedValue: 197,
      trialStartedAt: new Date(TRIAL_END.getTime() - 7 * DAY),
      trialEndsAt: TRIAL_END,
    },
  });
  created.dealIds.push(deal.id);
  return deal;
}

/** Cliente + negócio no ciclo, com (ou sem) projeto Bolten vinculado. */
async function fixture(opts: { bolten?: boolean } = {}) {
  const suffix = randomUUID();
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente Bolten ${suffix}`,
      email: `bolten-${suffix}@example.com`,
      status: "LEAD",
    },
  });
  created.clientIds.push(client.id);
  const deal = await dealFor(client.id);
  const project = opts.bolten === false ? null : await link(client.id);
  return { client, deal, project };
}

const reconcile = async (dealId: string, now: Date) =>
  reconcileDealLifecycle(dealId, await context(now));

/** Leva o cliente a SUSPENSO: cobrança do fim do teste vencida há 3 dias. */
async function suspend(dealId: string) {
  await reconcile(dealId, T0);
  return reconcile(dealId, SUSPENDED_AT);
}

/** O cliente paga a fatura em aberto e o ciclo é recalculado em `now`. */
async function pay(clientId: string, dealId: string, now: Date) {
  await prisma.invoice.updateMany({
    where: { clientId, status: "PENDING" },
    data: { status: "PAID", paidAt: now },
  });
  return reconcile(dealId, now);
}

/** Nova mensalidade que venceu e não foi paga (cliente que já pagou antes). */
async function overdueInvoice(clientId: string, dueDay: string) {
  return prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId,
      type: "RECEIVABLE",
      description: "Mensalidade de teste",
      amount: 197,
      dueDate: new Date(`${dueDay}T00:00:00Z`),
      status: "PENDING",
    },
  });
}

const actions = (clientId: string) =>
  prisma.boltenProjectAction.findMany({
    where: { clientId },
    orderBy: { sequence: "asc" },
  });

const pendings = async (clientId: string) =>
  (await actions(clientId)).filter((a) => a.status === "PENDING");

/** O que a confirmação do operador (4B.2) grava: PENDING → APPLIED. */
async function confirm(
  clientId: string,
  appliedAt: Date,
  confirmedAt = appliedAt,
) {
  const result = await prisma.boltenProjectAction.updateMany({
    where: { clientId, status: "PENDING" },
    data: { status: "APPLIED", appliedAt, confirmedAt },
  });
  expect(result.count).toBe(1);
}

const trail = (dealId: string, type: string) =>
  prisma.commercialFlowEvent.findMany({
    where: { dealId, type },
    orderBy: { createdAt: "asc" },
  });

const summary = async (clientId: string) =>
  (await actions(clientId)).map((a) => [
    a.sequence,
    a.action,
    a.status,
    a.cancelReason,
  ]);

describe("suspensão abre o pedido de desativação", () => {
  it("grava a ação PENDING com os dados do pedido e um evento na trilha", async () => {
    const { client, deal, project } = await fixture();

    await suspend(deal.id);

    const [action, ...rest] = await actions(client.id);
    expect(rest).toEqual([]);
    expect(action).toMatchObject({
      tenantId: TENANT,
      space: SPACE,
      clientId: client.id,
      dealId: deal.id,
      integrationId: project!.integrationId,
      externalProjectId: project!.externalProjectId,
      action: "DEACTIVATE_PROJECT",
      status: "PENDING",
      sequence: 1,
      reason: "SUSPENDED",
      dedupKey: `${client.id}:1`,
      appliedAt: null,
      confirmedAt: null,
      confirmedById: null,
      cancelledAt: null,
      cancelReason: null,
    });
    expect(action.requestedAt).toEqual(SUSPENDED_AT);
    expect(await trail(deal.id, "lifecycle.bolten_action_required")).toEqual([
      expect.objectContaining({
        metadata: expect.objectContaining({
          action: "DEACTIVATE_PROJECT",
          actionId: action.id,
        }),
      }),
    ]);
  });

  it("reconcile repetido sem fato novo não cria outra ação nem outro evento", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id);

    await reconcile(deal.id, noon("2026-10-27"));
    await reconcile(deal.id, noon("2026-10-28"));

    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
    expect(
      await trail(deal.id, "lifecycle.bolten_action_required"),
    ).toHaveLength(1);
  });

  it("cliente sem projeto Bolten vinculado nunca gera ação", async () => {
    const { client, deal } = await fixture({ bolten: false });

    await suspend(deal.id);

    expect(await actions(client.id)).toEqual([]);
    expect(await trail(deal.id, "lifecycle.bolten_action_required")).toEqual(
      [],
    );
  });

  it("cliente em dia e vinculado não tem ação nenhuma", async () => {
    const { client, deal } = await fixture();
    await reconcile(deal.id, T0); // aguardando pagamento

    expect(await actions(client.id)).toEqual([]);
  });
});

describe("cenários de mudança de estado", () => {
  it("1. DEACTIVATE pendente e o cliente paga antes da execução: cancela a velha, sem REACTIVATE", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id);

    await pay(client.id, deal.id, noon("2026-10-27"));

    const [action, ...rest] = await actions(client.id);
    expect(rest).toEqual([]); // nada foi desativado: não há o que reativar
    expect(action).toMatchObject({
      action: "DEACTIVATE_PROJECT",
      status: "CANCELLED",
      cancelReason: "SYSTEM_STALE",
      appliedAt: null,
    });
    expect(action.cancelledAt).toEqual(noon("2026-10-27"));
    expect(await trail(deal.id, "lifecycle.bolten_action_cancelled")).toEqual([
      expect.objectContaining({
        metadata: expect.objectContaining({
          actionId: action.id,
          reason: "SYSTEM_STALE",
        }),
      }),
    ]);
  });

  it("2. DEACTIVATE aplicado e o cliente paga: abre REACTIVATE", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id);
    await confirm(client.id, noon("2026-10-27"));

    await pay(client.id, deal.id, noon("2026-10-28"));

    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "APPLIED", null],
      [2, "REACTIVATE_PROJECT", "PENDING", null],
    ]);
    const [, reactivate] = await actions(client.id);
    expect(reactivate).toMatchObject({
      reason: "ACTIVE",
      dedupKey: `${client.id}:2`,
    });
  });

  it("3. REACTIVATE pendente e o cliente volta a ficar inadimplente: cancela, sem novo DEACTIVATE", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id);
    await confirm(client.id, noon("2026-10-27"));
    await pay(client.id, deal.id, noon("2026-10-28"));

    // Nova mensalidade vencida: cliente que já pagou é suspenso em D+6.
    await overdueInvoice(client.id, "2026-11-01");
    await reconcile(deal.id, noon("2026-11-08"));

    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "APPLIED", null],
      // O projeto segue desligado na Bolten: a reativação velha morre e
      // nenhuma desativação nova é pedida.
      [2, "REACTIVATE_PROJECT", "CANCELLED", "SYSTEM_STALE"],
    ]);
  });

  it("4. ação necessária cancelada por fora é recriada na próxima reconciliação", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id);
    // Alguém cancela direto no banco — a divergência continua existindo.
    await prisma.boltenProjectAction.updateMany({
      where: { clientId: client.id },
      data: { status: "CANCELLED", cancelledAt: noon("2026-10-27") },
    });

    await reconcile(deal.id, noon("2026-10-28"));

    const rows = await actions(client.id);
    expect(rows.map((a) => [a.sequence, a.action, a.status])).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED"],
      [2, "DEACTIVATE_PROJECT", "PENDING"],
    ]);
    expect(rows[1].requestedAt).toEqual(noon("2026-10-28"));
  });

  it("ciclo completo: desativa, reativa e suspende de novo abre novo DEACTIVATE", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id);
    await confirm(client.id, noon("2026-10-27"));
    await pay(client.id, deal.id, noon("2026-10-28"));
    await confirm(client.id, noon("2026-10-29"));

    await overdueInvoice(client.id, "2026-11-01");
    await reconcile(deal.id, noon("2026-11-08"));

    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "APPLIED", null],
      [2, "REACTIVATE_PROJECT", "APPLIED", null],
      [3, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
  });

  it("o pagamento que chega pelo webhook também atualiza a fila", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id);
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { clientId: client.id },
    });
    const paidAt = noon("2026-10-27");
    const paid = await prisma.invoice.update({
      where: { id: invoice.id },
      data: { status: "PAID", paidAt },
    });

    await afterInvoiceSettled(
      {
        id: paid.id,
        tenantId: paid.tenantId,
        space: paid.space,
        clientId: paid.clientId,
        proposalId: paid.proposalId,
        dueDate: paid.dueDate,
      },
      paidAt,
    );

    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "SYSTEM_STALE"],
    ]);
  });
});

describe("vínculo com o projeto", () => {
  it("vínculo criado DEPOIS da suspensão gera a ação no reconcile seguinte (sem mudança de estado)", async () => {
    const { client, deal } = await fixture({ bolten: false });
    await suspend(deal.id);
    expect(await actions(client.id)).toEqual([]);

    const project = await link(client.id);
    const result = await reconcile(deal.id, noon("2026-10-27"));

    expect(result.transitioned).toBe(false);
    expect(await actions(client.id)).toEqual([
      expect.objectContaining({
        action: "DEACTIVATE_PROJECT",
        status: "PENDING",
        externalProjectId: project.externalProjectId,
      }),
    ]);
  });

  it("vínculo removido cancela a pendência; religar o mesmo projeto reabre", async () => {
    const { client, deal, project } = await fixture();
    await suspend(deal.id);

    await prisma.clientIntegration.update({
      where: { id: project!.integrationId },
      data: { deletedAt: noon("2026-10-27") },
    });
    await reconcile(deal.id, noon("2026-10-27"));
    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "LINK_REMOVED"],
    ]);

    await prisma.clientIntegration.update({
      where: { id: project!.integrationId },
      data: { deletedAt: null },
    });
    await reconcile(deal.id, noon("2026-10-28"));
    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "LINK_REMOVED"],
      [2, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
  });

  it("projeto trocado: cancela a pendência do antigo e abre a do novo", async () => {
    const { client, deal, project } = await fixture();
    await suspend(deal.id);

    // Trocar de projeto reaproveita a MESMA linha de integração.
    const newProject = projectId();
    await prisma.clientIntegration.update({
      where: { id: project!.integrationId },
      data: { externalId: newProject },
    });
    await reconcile(deal.id, noon("2026-10-27"));

    const rows = await actions(client.id);
    expect(
      rows.map((a) => [a.status, a.cancelReason, a.externalProjectId]),
    ).toEqual([
      ["CANCELLED", "PROJECT_CHANGED", project!.externalProjectId],
      ["PENDING", null, newProject],
    ]);
    expect(rows[0].integrationId).toBe(rows[1].integrationId);
  });

  it("o estado aplicado é do PROJETO: ao mudar de cliente ele leva o próprio histórico", async () => {
    // Cliente A: projeto desativado de fato.
    const a = await fixture();
    await suspend(a.deal.id);
    await confirm(a.client.id, noon("2026-10-27"));
    // A solta o projeto; B (em dia) passa a usá-lo.
    await prisma.clientIntegration.update({
      where: { id: a.project!.integrationId },
      data: { deletedAt: noon("2026-10-28") },
    });
    const b = await fixture({ bolten: false });
    await link(b.client.id, a.project!.externalProjectId);

    await reconcile(b.deal.id, T0); // B aguardando pagamento → quer ligado

    expect(await summary(b.client.id)).toEqual([
      [1, "REACTIVATE_PROJECT", "PENDING", null],
    ]);
  });
});

describe("concorrência", () => {
  it("duas reconciliações simultâneas abrem UMA ação", async () => {
    const { client, deal } = await fixture();
    await reconcile(deal.id, T0);

    // DUAS, não mais: cada reconciliação segura uma conexão na transação e
    // ainda faz uma consulta aninhada (e-mail do cliente) por outra. O runner
    // do CI tem `connection_limit = 3`; com três simultâneas as três conexões
    // ficavam presas esperando uma quarta e o pool estourava por timeout.
    await Promise.all([
      reconcile(deal.id, SUSPENDED_AT),
      reconcile(deal.id, SUSPENDED_AT),
    ]);

    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
    expect(
      await trail(deal.id, "lifecycle.bolten_action_required"),
    ).toHaveLength(1);
  });

  it("dois negócios do MESMO cliente reconciliados ao mesmo tempo: uma ação (o lock do Deal não bastaria)", async () => {
    const { client, deal } = await fixture();
    const second = await dealFor(client.id);
    await reconcile(deal.id, T0);

    await Promise.all([
      reconcile(deal.id, SUSPENDED_AT),
      reconcile(second.id, SUSPENDED_AT),
    ]);

    expect(await pendings(client.id)).toHaveLength(1);
    expect(await actions(client.id)).toHaveLength(1);
  });

  it("pagamento concorrente com a suspensão: no fim não sobra pendência", async () => {
    const { client, deal } = await fixture();
    await reconcile(deal.id, T0);

    // O job de suspensão e o pagamento chegam juntos: conforme a ordem, a
    // desativação nem nasce ou nasce e é cancelada em seguida.
    await Promise.all([
      reconcile(deal.id, SUSPENDED_AT),
      (async () => {
        await prisma.invoice.updateMany({
          where: { clientId: client.id },
          data: { status: "PAID", paidAt: SUSPENDED_AT },
        });
        await reconcile(deal.id, SUSPENDED_AT);
      })(),
    ]);
    await reconcile(deal.id, noon("2026-10-27"));

    expect(await pendings(client.id)).toEqual([]);
    expect(
      (await actions(client.id)).filter((a) => a.status === "APPLIED"),
    ).toEqual([]);
  });

  it("suspensão e pagamento em sequência rápida convergem para zero pendências", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id);

    await prisma.invoice.updateMany({
      where: { clientId: client.id },
      data: { status: "PAID", paidAt: noon("2026-10-27") },
    });
    await Promise.all([
      reconcile(deal.id, noon("2026-10-27")),
      reconcile(deal.id, noon("2026-10-27")),
    ]);

    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "SYSTEM_STALE"],
    ]);
    expect(
      await trail(deal.id, "lifecycle.bolten_action_cancelled"),
    ).toHaveLength(1);
  });
});

describe("falha da sync: o ciclo segue, o erro aparece e a fila se recupera", () => {
  const NO_OUTCOME = { cancelled: null, created: null, foreignCancelled: 0 };

  /** Logs técnicos da falha da sync deste negócio (persistidos pelo logger). */
  async function syncFailureLogs(dealId: string) {
    const rows = await prisma.technicalLogEvent.findMany({
      where: { scope: "ciclo-vida", action: "bolten-action-sync" },
      orderBy: { createdAt: "asc" },
    });
    return rows.filter(
      (row) => (row.metadata as { dealId?: string } | null)?.dealId === dealId,
    );
  }

  afterEach(async () => {
    const mine = (
      await prisma.technicalLogEvent.findMany({
        where: { scope: "ciclo-vida", action: "bolten-action-sync" },
        select: { id: true, metadata: true },
      })
    ).filter((row) =>
      created.dealIds.includes(
        (row.metadata as { dealId?: string } | null)?.dealId ?? "",
      ),
    );
    await prisma.technicalLogEvent.deleteMany({
      where: { id: { in: mine.map((row) => row.id) } },
    });
  });

  it("erro de banco na sync: suspensão, bloqueio e e-mail saem mesmo assim; nada da fila fica pela metade; o erro é registrado; a rodada seguinte cria exatamente uma PENDING", async () => {
    const { client, deal, project } = await fixture();
    await reconcile(deal.id, T0);
    vi.mocked(syncBoltenAction).mockImplementationOnce(async (tx) => {
      // Grava uma ação e SÓ DEPOIS quebra no banco: o que a fila escreveu
      // tem de voltar atrás junto com o erro.
      await tx.boltenProjectAction.create({
        data: {
          tenantId: TENANT,
          space: SPACE,
          clientId: client.id,
          dealId: deal.id,
          integrationId: project!.integrationId,
          externalProjectId: project!.externalProjectId,
          action: "DEACTIVATE_PROJECT",
          sequence: 99,
          requestedAt: SUSPENDED_AT,
          reason: "SUSPENDED",
          dedupKey: `${client.id}:99`,
        },
      });
      await tx.$queryRawUnsafe('SELECT 1 FROM "tabela_inexistente_4b1"');
      return NO_OUTCOME;
    });

    const result = await reconcile(deal.id, SUSPENDED_AT);

    // O ciclo de vida concluiu: negócio em Suspenso, cliente bloqueado e o
    // aviso de suspensão na fila de e-mail.
    expect(result.transitioned).toBe(true);
    expect(result.to).toBe("SUSPENDED");
    expect(
      (await prisma.client.findUniqueOrThrow({ where: { id: client.id } }))
        .billingBlocked,
    ).toBe(true);
    expect(
      await prisma.emailDeliveryQueue.count({
        where: {
          idempotencyKey: { startsWith: `lifecycle:${deal.id}:SUSPENDED:` },
        },
      }),
    ).toBe(1);
    // Nada da fila ficou gravado pela metade.
    expect(await actions(client.id)).toEqual([]);

    // O erro NÃO foi engolido: está no log técnico, com contexto sanitizado.
    const logs = await syncFailureLogs(deal.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      level: "WARN",
      tenantId: TENANT,
      space: SPACE,
      metadata: { dealId: deal.id },
    });
    expect(logs[0].errorName).toBeTruthy();
    const serialized = JSON.stringify(logs[0]);
    expect(serialized).not.toContain(client.email as string);
    expect(serialized).not.toContain(project!.externalProjectId);

    // Recuperação: a próxima reconciliação refaz a fila — uma PENDING, não
    // duas, e sem novo erro.
    await reconcile(deal.id, noon("2026-10-27"));
    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
    expect(await syncFailureLogs(deal.id)).toHaveLength(1);
  });

  it("violação de unicidade dentro da sync nunca é engolida: fica registrada e a rodada seguinte recupera", async () => {
    const { client, deal, project } = await fixture();
    await reconcile(deal.id, T0);
    vi.mocked(syncBoltenAction).mockImplementationOnce(async (tx) => {
      const data = {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        dealId: deal.id,
        integrationId: project!.integrationId,
        externalProjectId: project!.externalProjectId,
        action: "DEACTIVATE_PROJECT" as const,
        sequence: 1,
        requestedAt: SUSPENDED_AT,
        reason: "SUSPENDED",
        dedupKey: `${client.id}:1`,
      };
      await tx.boltenProjectAction.create({ data });
      await tx.boltenProjectAction.create({ data }); // P2002 de verdade
      return NO_OUTCOME;
    });

    const result = await reconcile(deal.id, SUSPENDED_AT);

    expect(result.to).toBe("SUSPENDED");
    expect(await actions(client.id)).toEqual([]);
    const logs = await syncFailureLogs(deal.id);
    expect(logs).toHaveLength(1);
    expect(logs[0].errorName).toBe("PrismaClientKnownRequestError");

    await reconcile(deal.id, noon("2026-10-27"));
    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
  });

  it("falha da sync não derruba o pagamento: o cliente volta a ATIVO e é desbloqueado; a fila converge depois", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id); // DEACTIVATE pendente
    vi.mocked(syncBoltenAction).mockImplementationOnce(async (tx) => {
      await tx.$queryRawUnsafe('SELECT 1 FROM "tabela_inexistente_4b1"');
      return NO_OUTCOME;
    });

    const paid = await pay(client.id, deal.id, noon("2026-10-27"));

    expect(paid.to).toBe("ACTIVE");
    expect(
      (await prisma.client.findUniqueOrThrow({ where: { id: client.id } }))
        .billingBlocked,
    ).toBe(false);
    // A fila ficou para trás NESTA rodada — garantia eventual, não imediata…
    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
    expect(await syncFailureLogs(deal.id)).toHaveLength(1);

    // …e a invariante volta a valer na reconciliação seguinte.
    await reconcile(deal.id, noon("2026-10-28"));
    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "SYSTEM_STALE"],
    ]);
  });
});

describe("garantias do banco", () => {
  const row = (clientId: string, patch: Record<string, unknown> = {}) => ({
    tenantId: TENANT,
    space: SPACE,
    clientId,
    dealId: "deal-x",
    integrationId: "int-x",
    externalProjectId: "proj-x",
    action: "DEACTIVATE_PROJECT" as const,
    status: "PENDING" as const,
    sequence: 1,
    requestedAt: T0,
    reason: "SUSPENDED",
    dedupKey: `${clientId}:1`,
    ...patch,
  });

  const isUniqueViolation = (error: unknown) =>
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002";

  it("dedupKey é único por tenant", async () => {
    const { client } = await fixture({ bolten: false });
    await prisma.boltenProjectAction.create({
      data: row(client.id, { status: "CANCELLED" }),
    });

    await expect(
      prisma.boltenProjectAction.create({
        data: row(client.id, { status: "CANCELLED" }),
      }),
    ).rejects.toSatisfy(isUniqueViolation);
  });

  it("no máximo UMA ação PENDING por cliente; resolvidas não contam", async () => {
    const { client } = await fixture({ bolten: false });
    await prisma.boltenProjectAction.create({ data: row(client.id) });

    await expect(
      prisma.boltenProjectAction.create({
        data: row(client.id, { sequence: 2, dedupKey: `${client.id}:2` }),
      }),
    ).rejects.toSatisfy(isUniqueViolation);

    // Resolvida a primeira, a próxima PENDING entra.
    await prisma.boltenProjectAction.updateMany({
      where: { clientId: client.id },
      data: { status: "APPLIED", appliedAt: T0, confirmedAt: T0 },
    });
    await expect(
      prisma.boltenProjectAction.create({
        data: row(client.id, {
          sequence: 2,
          dedupKey: `${client.id}:2`,
          action: "REACTIVATE_PROJECT",
        }),
      }),
    ).resolves.toMatchObject({ status: "PENDING" });
  });

  it("no máximo UMA ação PENDING por PROJETO, mesmo em clientes diferentes; resolvidas não contam", async () => {
    const a = await fixture({ bolten: false });
    const b = await fixture({ bolten: false });
    const project = projectId();
    await prisma.boltenProjectAction.create({
      data: row(a.client.id, { externalProjectId: project }),
    });

    // Outro cliente, mesmo projeto, mesmo tenant e espaço: o banco recusa —
    // seja qual for a ação.
    for (const action of [
      "DEACTIVATE_PROJECT",
      "REACTIVATE_PROJECT",
    ] as const) {
      await expect(
        prisma.boltenProjectAction.create({
          data: row(b.client.id, { externalProjectId: project, action }),
        }),
      ).rejects.toSatisfy(isUniqueViolation);
    }

    // Resolvida a do primeiro, o segundo pode ter a sua.
    await prisma.boltenProjectAction.updateMany({
      where: { clientId: a.client.id },
      data: { status: "CANCELLED", cancelledAt: T0 },
    });
    await expect(
      prisma.boltenProjectAction.create({
        data: row(b.client.id, { externalProjectId: project }),
      }),
    ).resolves.toMatchObject({ status: "PENDING" });
  });

  it("o índice por projeto é por tenant + espaço: o mesmo project_id em outro tenant ou espaço não colide", async () => {
    const mine = await fixture({ bolten: false });
    const project = projectId();
    await prisma.boltenProjectAction.create({
      data: row(mine.client.id, { externalProjectId: project }),
    });

    const otherTenant = `t-bolten-${randomUUID().slice(0, 8)}`;
    const foreign = await prisma.client.create({
      data: {
        tenantId: otherTenant,
        space: SPACE,
        companyName: `Alheio ${randomUUID()}`,
      },
    });
    const otherSpace = await prisma.client.create({
      data: {
        tenantId: TENANT,
        space: "solar",
        companyName: `Outro espaço ${randomUUID()}`,
      },
    });
    created.clientIds.push(foreign.id, otherSpace.id);

    await expect(
      prisma.boltenProjectAction.create({
        data: row(foreign.id, {
          tenantId: otherTenant,
          externalProjectId: project,
        }),
      }),
    ).resolves.toMatchObject({ status: "PENDING" });
    await expect(
      prisma.boltenProjectAction.create({
        data: row(otherSpace.id, {
          space: "solar",
          externalProjectId: project,
        }),
      }),
    ).resolves.toMatchObject({ status: "PENDING" });
  });
});

describe("projeto que muda de cliente", () => {
  /** Tira o projeto do cliente atual (soft delete do vínculo) e o dá a outro. */
  async function moveProject(
    from: { integrationId: string; externalProjectId: string },
    toClientId: string,
  ) {
    await prisma.clientIntegration.update({
      where: { id: from.integrationId },
      data: { deletedAt: noon("2026-10-27") },
    });
    return link(toClientId, from.externalProjectId);
  }

  const pendingForProject = (externalProjectId: string) =>
    prisma.boltenProjectAction.findMany({
      where: {
        tenantId: TENANT,
        space: SPACE,
        externalProjectId,
        status: "PENDING",
      },
    });

  it("religado a B antes do reconcile de A: a pendência de A é cancelada antes de B abrir a dele — nunca duas para o mesmo projeto", async () => {
    const a = await fixture();
    await suspend(a.deal.id); // A -> DEACTIVATE P1 pendente
    const b = await fixture({ bolten: false });
    await suspend(b.deal.id); // B suspenso, ainda sem projeto
    const p1 = a.project!.externalProjectId;
    await moveProject(a.project!, b.client.id);

    await reconcile(b.deal.id, noon("2026-10-27")); // A ainda NÃO foi reconciliado

    const pending = await pendingForProject(p1);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      clientId: b.client.id,
      action: "DEACTIVATE_PROJECT",
    });
    const [old] = await actions(a.client.id);
    expect(old).toMatchObject({
      status: "CANCELLED",
      cancelReason: "LINK_REMOVED", // A ficou sem projeto
      note: "O projeto passou a ser de outro cliente.",
    });
    // A história aparece no negócio de A, não no de B.
    expect(
      await trail(a.deal.id, "lifecycle.bolten_action_cancelled"),
    ).toHaveLength(1);
    expect(
      await trail(b.deal.id, "lifecycle.bolten_action_cancelled"),
    ).toHaveLength(0);

    // O reconcile de A, quando vem, não tem mais nada a fazer.
    await reconcile(a.deal.id, noon("2026-10-28"));
    expect(await summary(a.client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "LINK_REMOVED"],
    ]);
    expect(await pendingForProject(p1)).toHaveLength(1);
  });

  it("B está em dia: a pendência velha de A é cancelada mesmo sem B precisar de ação", async () => {
    const a = await fixture();
    await suspend(a.deal.id);
    const b = await fixture({ bolten: false });
    await reconcile(b.deal.id, T0);
    await pay(b.client.id, b.deal.id, T0);
    const p1 = a.project!.externalProjectId;
    await moveProject(a.project!, b.client.id);

    await reconcile(b.deal.id, noon("2026-10-27"));

    // Ninguém pode confirmar a desativação de um projeto que hoje é de um
    // cliente ativo.
    expect(await pendingForProject(p1)).toEqual([]);
    expect(await summary(a.client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "LINK_REMOVED"],
    ]);
    expect(await actions(b.client.id)).toEqual([]);
  });

  it("A trocou para outro projeto e B ficou com o antigo: a pendência de A sai como PROJECT_CHANGED e A ganha a do projeto novo", async () => {
    const a = await fixture();
    await suspend(a.deal.id);
    const b = await fixture({ bolten: false });
    await suspend(b.deal.id);
    const p1 = a.project!.externalProjectId;
    const p2 = projectId();
    // A mesma linha de integração de A passa a apontar para P2; B pega P1.
    await prisma.clientIntegration.update({
      where: { id: a.project!.integrationId },
      data: { externalId: p2 },
    });
    await link(b.client.id, p1);

    await reconcile(b.deal.id, noon("2026-10-27"));
    expect(await summary(a.client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "PROJECT_CHANGED"],
    ]);
    expect((await pendingForProject(p1)).map((row) => row.clientId)).toEqual([
      b.client.id,
    ]);

    await reconcile(a.deal.id, noon("2026-10-28"));
    expect(
      (await actions(a.client.id)).map((row) => [
        row.status,
        row.externalProjectId,
      ]),
    ).toEqual([
      ["CANCELLED", p1],
      ["PENDING", p2],
    ]);
    expect(await pendingForProject(p2)).toHaveLength(1);
  });

  it("concorrência: A e B reconciliados ao mesmo tempo depois da troca — uma PENDING do projeto, cancelamento único e nenhum erro", async () => {
    const a = await fixture();
    await suspend(a.deal.id);
    const b = await fixture({ bolten: false });
    await suspend(b.deal.id);
    const p1 = a.project!.externalProjectId;
    await moveProject(a.project!, b.client.id);
    const startedAt = new Date();

    await Promise.all([
      reconcile(a.deal.id, noon("2026-10-27")),
      reconcile(b.deal.id, noon("2026-10-27")),
    ]);

    const pending = await pendingForProject(p1);
    expect(pending.map((row) => row.clientId)).toEqual([b.client.id]);
    expect(await summary(a.client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "LINK_REMOVED"],
    ]);
    expect(await summary(b.client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
    // Quem quer que tenha cancelado a de A, cancelou uma vez só.
    expect(
      await trail(a.deal.id, "lifecycle.bolten_action_cancelled"),
    ).toHaveLength(1);
    // A corrida foi resolvida pelos locks, não por erro do banco.
    const failures = await prisma.technicalLogEvent.findMany({
      where: {
        scope: "ciclo-vida",
        action: "bolten-action-sync",
        createdAt: { gte: startedAt },
      },
    });
    expect(
      failures.filter((row) =>
        [a.deal.id, b.deal.id].includes(
          (row.metadata as { dealId?: string } | null)?.dealId ?? "",
        ),
      ),
    ).toEqual([]);
  });

  it("vínculo que muda enquanto a sync espera o lock do projeto: o dono antigo não decide mais sobre ele", async () => {
    // A está suspenso e vinculado a P1, ainda sem ação (trava estava
    // desligada): a próxima sync dele abriria DEACTIVATE de P1.
    setBoltenProjectActionsEnabledForTest(false);
    const a = await fixture();
    await suspend(a.deal.id);
    const b = await fixture({ bolten: false });
    await reconcile(b.deal.id, T0);
    await pay(b.client.id, b.deal.id, T0); // B em dia
    setBoltenProjectActionsEnabledForTest(true);
    const p1 = a.project!.externalProjectId;

    // Outra transação segura o lock de P1.
    let lockHeld!: () => void;
    const held = new Promise<void>((resolve) => (lockHeld = resolve));
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const holder = prisma.$transaction(
      async (tx) => {
        await acquireBoltenProjectLock(
          tx,
          { tenantId: TENANT, space: SPACE },
          p1,
        );
        lockHeld();
        await released;
      },
      { timeout: 20_000 },
    );
    await held;

    // A sync de A lê o vínculo (P1) e fica esperando o lock…
    const syncOfA = reconcile(a.deal.id, noon("2026-10-27"));
    const waitingForLock = async () => {
      const [row] = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted`;
      return row.n > 0;
    };
    for (let i = 0; i < 100 && !(await waitingForLock()); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(await waitingForLock()).toBe(true);

    // …e nesse meio-tempo P1 passa para B.
    await moveProject(a.project!, b.client.id);
    release();
    await Promise.all([holder, syncOfA]);

    // A relê o vínculo depois do lock: P1 não é mais dele, nada é aberto.
    expect(await actions(a.client.id)).toEqual([]);
    expect(await pendingForProject(p1)).toEqual([]);
  });

  it("pendência do mesmo project_id em OUTRO tenant ou espaço não é tocada nem impede a daqui", async () => {
    const b = await fixture();
    const p1 = b.project!.externalProjectId;
    const otherTenant = `t-bolten-${randomUUID().slice(0, 8)}`;
    const foreign = await prisma.client.create({
      data: {
        tenantId: otherTenant,
        space: SPACE,
        companyName: `Alheio ${randomUUID()}`,
      },
    });
    const otherSpace = await prisma.client.create({
      data: {
        tenantId: TENANT,
        space: "solar",
        companyName: `Outro espaço ${randomUUID()}`,
      },
    });
    created.clientIds.push(foreign.id, otherSpace.id);
    for (const [tenantId, space, clientId] of [
      [otherTenant, SPACE, foreign.id],
      [TENANT, "solar", otherSpace.id],
    ] as const) {
      await prisma.boltenProjectAction.create({
        data: {
          tenantId,
          space,
          clientId,
          dealId: "deal-alheio",
          integrationId: "int-alheio",
          externalProjectId: p1,
          action: "DEACTIVATE_PROJECT",
          status: "PENDING",
          sequence: 1,
          requestedAt: T0,
          reason: "SUSPENDED",
          dedupKey: `${clientId}:1`,
        },
      });
    }

    await suspend(b.deal.id);

    expect(await summary(b.client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
    expect(
      await prisma.boltenProjectAction.count({
        where: {
          clientId: { in: [foreign.id, otherSpace.id] },
          status: "PENDING",
        },
      }),
    ).toBe(2);
  });
});

describe("isolamento de tenant e espaço", () => {
  it("ação confirmada do mesmo projeto em OUTRO tenant ou espaço não muda o estado daqui", async () => {
    const { client, deal, project } = await fixture();
    // "Desativado" segundo outro tenant e segundo outro espaço — não é daqui.
    const foreignTenant = `t-bolten-${randomUUID().slice(0, 8)}`;
    const foreignClient = await prisma.client.create({
      data: {
        tenantId: foreignTenant,
        space: SPACE,
        companyName: `Alheio ${randomUUID()}`,
      },
    });
    const otherSpaceClient = await prisma.client.create({
      data: {
        tenantId: TENANT,
        space: "solar",
        companyName: `Outro espaço ${randomUUID()}`,
      },
    });
    created.clientIds.push(foreignClient.id, otherSpaceClient.id);
    for (const [tenantId, space, clientId] of [
      [foreignTenant, SPACE, foreignClient.id],
      [TENANT, "solar", otherSpaceClient.id],
    ] as const) {
      await prisma.boltenProjectAction.create({
        data: {
          tenantId,
          space,
          clientId,
          dealId: "deal-alheio",
          integrationId: "int-alheio",
          externalProjectId: project!.externalProjectId,
          action: "DEACTIVATE_PROJECT",
          status: "APPLIED",
          sequence: 1,
          requestedAt: T0,
          reason: "SUSPENDED",
          dedupKey: `${clientId}:1`,
          appliedAt: T0,
          confirmedAt: T0,
        },
      });
    }

    await suspend(deal.id);

    // Se o histórico alheio contasse, o projeto pareceria já desligado e
    // nenhuma desativação seria pedida.
    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
  });

  it("vínculo gravado em outro tenant ou espaço não conta como vínculo do cliente", async () => {
    const { client, deal } = await fixture({ bolten: false });
    await prisma.clientIntegration.create({
      data: {
        tenantId: `t-bolten-${randomUUID().slice(0, 8)}`,
        space: SPACE,
        clientId: client.id,
        platform: "BOLTEN",
        externalId: projectId(),
        status: "CONNECTED",
      },
    });

    await suspend(deal.id);

    expect(await actions(client.id)).toEqual([]);
  });

  it("as ações gravadas levam o tenant e o espaço do ciclo, nunca um padrão", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id);

    expect(
      await prisma.boltenProjectAction.count({
        where: {
          clientId: client.id,
          NOT: { tenantId: TENANT, space: SPACE },
        },
      }),
    ).toBe(0);
  });
});

describe("trava de implantação", () => {
  it("desligada: nenhuma ação é gravada e a trilha segue como antes do 4B", async () => {
    setBoltenProjectActionsEnabledForTest(false);
    const { client, deal } = await fixture();

    await suspend(deal.id);

    expect(await actions(client.id)).toEqual([]);
    expect(await trail(deal.id, "lifecycle.bolten_action_required")).toEqual([
      expect.objectContaining({
        metadata: expect.objectContaining({ action: "DEACTIVATE_PROJECT" }),
      }),
    ]);
  });

  it("ligar depois da suspensão abre a ação na rodada seguinte (primeira execução)", async () => {
    setBoltenProjectActionsEnabledForTest(false);
    const { client, deal } = await fixture();
    await suspend(deal.id);

    setBoltenProjectActionsEnabledForTest(true);
    await reconcile(deal.id, noon("2026-10-27"));

    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
  });
});

describe("cliente que saiu do ciclo de vida", () => {
  it("a pendência dele é cancelada na varredura; a de quem foi avaliado e a aberta nesta rodada ficam", async () => {
    const gone = await fixture();
    const kept = await fixture();
    const fresh = await fixture();
    await suspend(gone.deal.id);
    await suspend(kept.deal.id);
    const cycleStartedAt = noon("2026-10-27");
    // `fresh` teve a ação aberta DURANTE a rodada, por outro processo.
    await reconcile(fresh.deal.id, T0);
    await reconcile(fresh.deal.id, cycleStartedAt);

    const cancelled = await cancelBoltenActionsOutsideLifecycle({
      tenantId: TENANT,
      space: SPACE,
      // `gone` não está mais entre os negócios do ciclo; `fresh` ainda não
      // tinha sido listado quando a rodada começou.
      evaluatedClientIds: [kept.client.id],
      cycleStartedAt,
      now: cycleStartedAt,
    });

    expect(cancelled).toBeGreaterThanOrEqual(1);
    expect(await summary(gone.client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "SYSTEM_STALE"],
    ]);
    expect(await summary(kept.client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
    expect(await summary(fresh.client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
  });

  it("negócio que sai do ciclo dentro do reconcile cancela a pendência", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id);

    // Sem teste e sem faturas, o cliente deixa de ter estado no ciclo.
    await prisma.invoice.deleteMany({ where: { clientId: client.id } });
    await prisma.deal.update({
      where: { id: deal.id },
      data: { trialEndsAt: null },
    });
    await reconcile(deal.id, noon("2026-10-27"));

    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "CANCELLED", "SYSTEM_STALE"],
    ]);
  });
});

describe("prévia de implantação (somente leitura)", () => {
  it("antes de ligar a trava, mostra exatamente o que a primeira execução abre — e não grava nada", async () => {
    setBoltenProjectActionsEnabledForTest(false);
    const suspended = await fixture();
    const active = await fixture();
    const unlinked = await fixture({ bolten: false });
    await suspend(suspended.deal.id);
    await suspend(unlinked.deal.id);
    await reconcile(active.deal.id, T0);
    await pay(active.client.id, active.deal.id, T0); // em dia

    const preview = await previewBoltenActionRollout(
      { tenantId: TENANT, space: SPACE },
      { now: noon("2026-10-27") },
    );

    expect(preview.enabled).toBe(false);
    expect(preview.evaluatedAt).toBe(noon("2026-10-27").toISOString());
    const mine = preview.items.filter((item) =>
      created.clientIds.includes(item.clientId),
    );
    expect(mine).toEqual([
      expect.objectContaining({
        clientId: suspended.client.id,
        dealId: suspended.deal.id,
        externalProjectId: suspended.project!.externalProjectId,
        projectName: "Projeto de teste",
        lifecycleState: "SUSPENDED",
        stageState: "SUSPENDED",
        create: "DEACTIVATE_PROJECT",
        cancel: null,
      }),
    ]);
    expect(preview.wouldCreate.DEACTIVATE_PROJECT).toBeGreaterThanOrEqual(1);
    expect(preview.linkedOff).toBeGreaterThanOrEqual(1);
    expect(preview.linkedClients).toBeGreaterThanOrEqual(2);
    // Somente leitura.
    expect(
      await prisma.boltenProjectAction.count({
        where: { clientId: { in: created.clientIds } },
      }),
    ).toBe(0);

    // A primeira execução com a trava ligada abre exatamente o previsto.
    setBoltenProjectActionsEnabledForTest(true);
    for (const f of [suspended, active, unlinked]) {
      await reconcile(f.deal.id, noon("2026-10-27"));
    }
    const opened = await prisma.boltenProjectAction.findMany({
      where: { clientId: { in: created.clientIds } },
      select: { clientId: true, action: true, externalProjectId: true },
    });
    expect(opened).toEqual(
      mine.map((item) => ({
        clientId: item.clientId,
        action: item.create,
        externalProjectId: item.externalProjectId,
      })),
    );
  });

  it("outro tenant ou espaço sem ciclo de vida: prévia vazia", async () => {
    await suspend((await fixture()).deal.id);

    for (const scope of [
      { tenantId: "outro-tenant", space: SPACE },
      { tenantId: TENANT, space: "particular" },
    ]) {
      const preview = await previewBoltenActionRollout(scope);
      expect(preview.items).toEqual([]);
      expect(preview.lifecycleClients).toBe(0);
    }
  });

  it("rota: só admin; tenant e espaço vêm da sessão", async () => {
    const { deal } = await fixture();
    await suspend(deal.id);

    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenError());
    const denied = await previewRoute();
    expect(denied.status).toBe(403);
    expect(await denied.json()).not.toHaveProperty("preview");

    vi.mocked(requireAdmin).mockResolvedValue({
      id: "admin-1",
    } as Awaited<ReturnType<typeof requireAdmin>>);
    const ok = await previewRoute();
    expect(ok.status).toBe(200);
    const body = await ok.json();
    // A rota usa o relógio real, então aqui só o que não depende da data: o
    // formato e a contagem das pendências que já existem.
    expect(body.preview).toMatchObject({
      enabled: true,
      wouldCreate: {
        DEACTIVATE_PROJECT: expect.any(Number),
        REACTIVATE_PROJECT: expect.any(Number),
      },
      items: expect.any(Array),
    });
    expect(body.preview.pendingNow).toBeGreaterThanOrEqual(1);
  });
});

describe("prévia usa os fatos do ciclo, não a etapa do CRM", () => {
  const mineIn = (
    preview: Awaited<ReturnType<typeof previewBoltenActionRollout>>,
  ) =>
    preview.items.filter((item) => created.clientIds.includes(item.clientId));

  const slugOf = async (dealId: string) =>
    (
      await prisma.deal.findUniqueOrThrow({
        where: { id: dealId },
        select: { pipelineStage: { select: { slug: true } } },
      })
    ).pipelineStage?.slug;

  it("negócio AINDA em Suspenso, mas o pagamento já foi confirmado: não sugere DEACTIVATE", async () => {
    setBoltenProjectActionsEnabledForTest(false);
    const { client, deal } = await fixture();
    await suspend(deal.id);
    // O pagamento entrou e o ciclo ainda não rodou: o CRM segue em Suspenso.
    await prisma.invoice.updateMany({
      where: { clientId: client.id },
      data: { status: "PAID", paidAt: noon("2026-10-27") },
    });
    expect(await slugOf(deal.id)).toBe("suspenso");

    const preview = await previewBoltenActionRollout(
      { tenantId: TENANT, space: SPACE },
      { now: noon("2026-10-27") },
    );

    expect(mineIn(preview)).toEqual([]);
    // E a primeira execução de verdade concorda com a prévia.
    setBoltenProjectActionsEnabledForTest(true);
    await reconcile(deal.id, noon("2026-10-27"));
    expect(await actions(client.id)).toEqual([]);
  });

  it("negócio AINDA em Ativo, mas a fatura já venceu além do prazo: mostra DEACTIVATE", async () => {
    setBoltenProjectActionsEnabledForTest(false);
    const { client, deal, project } = await fixture();
    await reconcile(deal.id, T0);
    await pay(client.id, deal.id, T0);
    // Inadimplência nova e o ciclo ainda não rodou: o CRM segue em Ativo.
    await overdueInvoice(client.id, "2026-11-01");
    expect(await slugOf(deal.id)).toBe("ativo");

    const preview = await previewBoltenActionRollout(
      { tenantId: TENANT, space: SPACE },
      { now: noon("2026-11-08") }, // D+7: suspenso pelos fatos
    );

    expect(mineIn(preview)).toEqual([
      expect.objectContaining({
        clientId: client.id,
        externalProjectId: project!.externalProjectId,
        lifecycleState: "SUSPENDED",
        stageState: "ACTIVE",
        create: "DEACTIVATE_PROJECT",
      }),
    ]);
    setBoltenProjectActionsEnabledForTest(true);
    await reconcile(deal.id, noon("2026-11-08"));
    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
  });

  it("pendência que ficou velha por um pagamento ainda não reconciliado aparece como cancelamento", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id); // trava ligada: DEACTIVATE pendente
    await prisma.invoice.updateMany({
      where: { clientId: client.id },
      data: { status: "PAID", paidAt: noon("2026-10-27") },
    });

    const preview = await previewBoltenActionRollout(
      { tenantId: TENANT, space: SPACE },
      { now: noon("2026-10-27") },
    );

    expect(mineIn(preview)).toEqual([
      expect.objectContaining({
        clientId: client.id,
        lifecycleState: "ACTIVE",
        stageState: "SUSPENDED",
        create: null,
        cancel: "SYSTEM_STALE",
      }),
    ]);
    // A prévia só mostrou: a pendência continua lá.
    expect(await summary(client.id)).toEqual([
      [1, "DEACTIVATE_PROJECT", "PENDING", null],
    ]);
  });

  it("é estritamente somente leitura: nada é movido, cobrado, enfileirado, bloqueado ou gravado — mesmo com a trava ligada", async () => {
    // Três clientes cujo reconcile TERIA efeito colateral agora:
    const wouldCharge = await fixture(); // fim do teste sem fatura → cobraria
    const wouldSuspend = await fixture(); // fatura vencida → suspenderia
    await reconcile(wouldSuspend.deal.id, T0);
    const wouldReactivate = await fixture(); // pago → reativaria e desbloquearia
    setBoltenProjectActionsEnabledForTest(false);
    await suspend(wouldReactivate.deal.id);
    await prisma.invoice.updateMany({
      where: { clientId: wouldReactivate.client.id },
      data: { status: "PAID", paidAt: noon("2026-10-27") },
    });
    setBoltenProjectActionsEnabledForTest(true);

    const snapshot = async () => ({
      deals: await prisma.deal.findMany({
        where: { id: { in: created.dealIds } },
        orderBy: { id: "asc" },
        select: {
          id: true,
          stageId: true,
          stage: true,
          nextAction: true,
          wonAt: true,
          updatedAt: true,
        },
      }),
      clients: await prisma.client.findMany({
        where: { id: { in: created.clientIds } },
        orderBy: { id: "asc" },
        select: {
          id: true,
          billingBlocked: true,
          billingBlockedAt: true,
          updatedAt: true,
        },
      }),
      invoices: await prisma.invoice.findMany({
        where: { clientId: { in: created.clientIds } },
        orderBy: { id: "asc" },
        select: { id: true, status: true, updatedAt: true },
      }),
      emails: await prisma.emailDeliveryQueue.count({
        where: { clientId: { in: created.clientIds } },
      }),
      events: await prisma.commercialFlowEvent.count({
        where: { dealId: { in: created.dealIds } },
      }),
      actions: await prisma.boltenProjectAction.count({
        where: { clientId: { in: created.clientIds } },
      }),
      links: await prisma.clientIntegration.findMany({
        where: { clientId: { in: created.clientIds } },
        orderBy: { id: "asc" },
        select: { id: true, externalId: true, updatedAt: true },
      }),
    });
    const before = await snapshot();

    const preview = await previewBoltenActionRollout(
      { tenantId: TENANT, space: SPACE },
      { now: noon("2026-10-27") },
    );

    expect(await snapshot()).toEqual(before);
    // E a prévia enxergou os três pelos fatos.
    const byClient = new Map(
      mineIn(preview).map((item) => [item.clientId, item]),
    );
    expect(byClient.get(wouldSuspend.client.id)).toMatchObject({
      lifecycleState: "SUSPENDED",
      create: "DEACTIVATE_PROJECT",
    });
    expect(byClient.has(wouldCharge.client.id)).toBe(false);
    expect(byClient.has(wouldReactivate.client.id)).toBe(false);
  });
});

describe("histórico para o custo (4D.2)", () => {
  it("listBoltenOffPeriods: da desativação aplicada até a reativação aplicada", async () => {
    const { client, deal, project } = await fixture();
    await suspend(deal.id);
    // O operador fez dia 27 e só registrou dia 29 (appliedAt retroativo).
    await confirm(client.id, noon("2026-10-27"), noon("2026-10-29"));

    expect(
      await listBoltenOffPeriods({
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
      }),
    ).toEqual([
      {
        externalProjectId: project!.externalProjectId,
        offFrom: noon("2026-10-27"),
        offUntil: null,
      },
    ]);

    await pay(client.id, deal.id, noon("2026-10-30"));
    await confirm(client.id, noon("2026-10-31"));

    expect(
      await listBoltenOffPeriods({
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
      }),
    ).toEqual([
      {
        externalProjectId: project!.externalProjectId,
        offFrom: noon("2026-10-27"),
        offUntil: noon("2026-10-31"),
      },
    ]);
  });

  it("ação pendente ou cancelada não abre período; outro tenant não enxerga", async () => {
    const { client, deal } = await fixture();
    await suspend(deal.id); // só PENDING

    expect(
      await listBoltenOffPeriods({
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
      }),
    ).toEqual([]);

    await confirm(client.id, noon("2026-10-27"));
    expect(
      await listBoltenOffPeriods({
        tenantId: "outro-tenant",
        space: SPACE,
        clientId: client.id,
      }),
    ).toEqual([]);
  });
});
