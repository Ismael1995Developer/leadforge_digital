/**
 * Confirmação manual das ações Bolten (PR 4B.2) contra o Postgres de teste,
 * dirigida pelo ciclo de vida de verdade (`reconcileDealLifecycle`): a ação é
 * aberta pela sync do 4B.1 e confirmada pelo operador. Relógio injetado; SMTP
 * sempre mockado; NENHUMA chamada à Bolten (o módulo nem importa o adapter).
 *
 * Usa o tenant/space reais (`leadforge`/`marketing`), como o teste do 4B.1:
 * é por eles que o pipeline "Aquisição Digital" é resolvido.
 */

import { randomUUID } from "crypto";
import { NextRequest } from "next/server";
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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...real,
    sendEmail: vi.fn().mockResolvedValue({ success: true, messageId: "m" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { requireAdmin } from "@backend/lib/auth-guard";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { GET as listRoute } from "@/app/api/painel/bolten-acoes/route";
import { POST as confirmRoute } from "@/app/api/painel/bolten-acoes/[id]/confirmar/route";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import {
  reconcileDealLifecycle,
  resolveLifecyclePipeline,
  type LifecycleContext,
} from "@backend/lib/ciclo-vida/repository";
import { LIFECYCLE_PIPELINE_STAGES } from "@backend/lib/ciclo-vida/types";
import { setBoltenProjectActionsEnabledForTest } from "./flag";
import { confirmBoltenAction, listBoltenActions } from "./operacao";
import { listBoltenOffPeriods } from "./repository";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing" as const;
const TZ = "America/Sao_Paulo";
const DAY = 86_400_000;
const TRIAL_END = new Date("2026-10-20T16:00:00Z");
const T0 = new Date("2026-10-20T17:00:00Z");
/** Cliente novo sem pagar: suspenso a partir de D+3 do vencimento (23/10). */
const SUSPENDED_AT = new Date("2026-10-26T15:00:00Z");
/** Quando o operador confirma: logo depois da suspensão. */
const CONFIRM_NOW = new Date("2026-10-26T16:00:00Z");
const APPLIED_AT = new Date("2026-10-26T12:00:00Z");
const USER = "user-admin-4b2";

const created = { clientIds: [] as string[], dealIds: [] as string[] };

beforeAll(async () => {
  requireTestDatabaseUrl();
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
  vi.useRealTimers();
  setBoltenProjectActionsEnabledForTest(undefined);
  vi.mocked(requireAdmin).mockReset();
  const { clientIds, dealIds } = created;
  const actionIds = (
    await prisma.boltenProjectAction.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((a) => a.id);
  const invoiceIds = (
    await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((inv) => inv.id);
  await prisma.userActivityEvent.deleteMany({
    where: { entity: "BoltenProjectAction", entityId: { in: actionIds } },
  });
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
  await prisma.clientIntegration.deleteMany({
    where: { clientId: { in: clientIds } },
  });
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

async function link(clientId: string, externalId = `proj-${randomUUID()}`) {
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

async function fixture() {
  const suffix = randomUUID();
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente 4B2 ${suffix}`,
      email: `bolten-4b2-${suffix}@example.com`,
      status: "LEAD",
    },
  });
  created.clientIds.push(client.id);
  const pipeline = await resolveLifecyclePipeline(SPACE);
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `Teste ${randomUUID()}`,
      clientId: client.id,
      pipelineId: pipeline!.pipelineId,
      stageId: pipeline!.stageBySlug.get("teste_7_dias")!.id,
      stage: "NEGOTIATION",
      estimatedValue: 197,
      trialStartedAt: new Date(TRIAL_END.getTime() - 7 * DAY),
      trialEndsAt: TRIAL_END,
    },
  });
  created.dealIds.push(deal.id);
  const project = await link(client.id);
  return { client, deal, project };
}

const reconcile = async (dealId: string, now: Date) =>
  reconcileDealLifecycle(dealId, await context(now));

/** Leva o cliente a SUSPENSO e devolve a ação PENDING aberta pela sync. */
async function suspended() {
  const fx = await fixture();
  await reconcile(fx.deal.id, T0);
  await reconcile(fx.deal.id, SUSPENDED_AT);
  const action = await prisma.boltenProjectAction.findFirstOrThrow({
    where: { clientId: fx.client.id, status: "PENDING" },
  });
  expect(action.action).toBe("DEACTIVATE_PROJECT");
  return { ...fx, action };
}

const input = (
  actionId: string,
  extra: Partial<Parameters<typeof confirmBoltenAction>[0]> = {},
) => ({
  tenantId: TENANT,
  space: SPACE as string,
  actionId,
  userId: USER,
  actorName: "Admin Teste",
  appliedAt: APPLIED_AT,
  note: null,
  now: CONFIRM_NOW,
  ...extra,
});

const rowOf = (id: string) =>
  prisma.boltenProjectAction.findUniqueOrThrow({ where: { id } });
const appliedEvents = (dealId: string) =>
  prisma.commercialFlowEvent.findMany({
    where: { dealId, type: "lifecycle.bolten_action_applied" },
  });
const auditOf = (actionId: string) =>
  prisma.userActivityEvent.findMany({
    where: {
      entity: "BoltenProjectAction",
      entityId: actionId,
      type: "BOLTEN_ACTION_CONFIRMED",
    },
  });
const offPeriods = (clientId: string) =>
  listBoltenOffPeriods({ tenantId: TENANT, space: SPACE, clientId });

/** O cliente paga e o ciclo reabre a ação (REACTIVATE_PROJECT). */
async function payAndReopen(clientId: string, dealId: string, paidAt: Date) {
  await prisma.invoice.updateMany({
    where: { clientId, status: "PENDING" },
    data: { status: "PAID", paidAt },
  });
  await reconcile(dealId, paidAt);
  return prisma.boltenProjectAction.findFirstOrThrow({
    where: { clientId, status: "PENDING" },
  });
}

describe("confirmação feliz", () => {
  it("marca APPLIED com appliedAt retroativo, grava trilha e auditoria sem a nota", async () => {
    const { action, deal } = await suspended();

    const result = await confirmBoltenAction(
      input(action.id, { note: "Feito na Área do Parceiro" }),
    );

    expect(result.alreadyApplied).toBe(false);
    expect(result.action).toMatchObject({
      status: "APPLIED",
      note: "Feito na Área do Parceiro",
    });
    const row = await rowOf(action.id);
    expect(row).toMatchObject({
      status: "APPLIED",
      confirmedById: USER,
      note: "Feito na Área do Parceiro",
    });
    expect(row.appliedAt?.toISOString()).toBe(APPLIED_AT.toISOString());
    expect(row.confirmedAt?.toISOString()).toBe(CONFIRM_NOW.toISOString());

    expect(await appliedEvents(deal.id)).toHaveLength(1);
    const [audit] = await auditOf(action.id);
    expect(audit).toMatchObject({
      userId: USER,
      module: "configuracoes",
      space: SPACE,
    });
    const serialized = JSON.stringify(audit.changes);
    expect(serialized).toContain(APPLIED_AT.toISOString());
    expect(serialized).not.toContain("Área do Parceiro");
  });

  it("alimenta os períodos OFF do 4D: desativação abre, reativação fecha", async () => {
    const { action, client, deal } = await suspended();
    await confirmBoltenAction(input(action.id));

    expect(await offPeriods(client.id)).toEqual([
      expect.objectContaining({ offFrom: APPLIED_AT, offUntil: null }),
    ]);

    const reactivate = await payAndReopen(
      client.id,
      deal.id,
      new Date("2026-10-28T15:00:00Z"),
    );
    expect(reactivate.action).toBe("REACTIVATE_PROJECT");
    const reactivatedAt = new Date("2026-10-28T15:30:00Z");
    await confirmBoltenAction(
      input(reactivate.id, {
        appliedAt: reactivatedAt,
        now: new Date("2026-10-28T16:00:00Z"),
      }),
    );

    expect(await offPeriods(client.id)).toEqual([
      expect.objectContaining({ offFrom: APPLIED_AT, offUntil: reactivatedAt }),
    ]);
  });
});

describe("idempotência e concorrência", () => {
  it("confirmar de novo devolve o estado atual sem novo evento nem auditoria", async () => {
    const { action, deal } = await suspended();
    await confirmBoltenAction(input(action.id));
    const again = await confirmBoltenAction(
      input(action.id, { appliedAt: new Date("2026-10-26T14:00:00Z") }),
    );

    expect(again.alreadyApplied).toBe(true);
    expect(again.action.appliedAt).toBe(APPLIED_AT.toISOString());
    expect(await appliedEvents(deal.id)).toHaveLength(1);
    expect(await auditOf(action.id)).toHaveLength(1);
  });

  it("duas confirmações simultâneas aplicam uma vez só", async () => {
    const { action, deal } = await suspended();

    const results = await Promise.all([
      confirmBoltenAction(input(action.id)),
      confirmBoltenAction(input(action.id)),
    ]);

    expect(results.filter((r) => !r.alreadyApplied)).toHaveLength(1);
    expect(await appliedEvents(deal.id)).toHaveLength(1);
    expect(await auditOf(action.id)).toHaveLength(1);
  });
});

describe("revalidação (ação velha nunca vira APPLIED)", () => {
  it("pagamento antes da confirmação: 409 e a sync cancela", async () => {
    const { action, client } = await suspended();
    // Pagou, mas nenhuma reconciliação rodou ainda: a linha da tela está velha.
    await prisma.invoice.updateMany({
      where: { clientId: client.id, status: "PENDING" },
      data: { status: "PAID", paidAt: new Date("2026-10-26T15:30:00Z") },
    });

    await expect(confirmBoltenAction(input(action.id))).rejects.toBeInstanceOf(
      ConflictError,
    );

    expect(await rowOf(action.id)).toMatchObject({
      status: "CANCELLED",
      cancelReason: "SYSTEM_STALE",
      appliedAt: null,
      confirmedById: null,
    });
    expect(await auditOf(action.id)).toHaveLength(0);
    expect(await offPeriods(client.id)).toEqual([]);
  });

  it("vínculo removido: 409 e LINK_REMOVED", async () => {
    const { action, project } = await suspended();
    await prisma.clientIntegration.update({
      where: { id: project.integrationId },
      data: { deletedAt: new Date() },
    });

    await expect(confirmBoltenAction(input(action.id))).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(await rowOf(action.id)).toMatchObject({
      status: "CANCELLED",
      cancelReason: "LINK_REMOVED",
    });
  });

  it("projeto trocado: 409, PROJECT_CHANGED e a sync abre a ação do projeto novo", async () => {
    const { action, client, project } = await suspended();
    const newProject = `proj-${randomUUID()}`;
    await prisma.clientIntegration.update({
      where: { id: project.integrationId },
      data: { externalId: newProject },
    });

    await expect(confirmBoltenAction(input(action.id))).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(await rowOf(action.id)).toMatchObject({
      status: "CANCELLED",
      cancelReason: "PROJECT_CHANGED",
    });
    const next = await prisma.boltenProjectAction.findFirstOrThrow({
      where: { clientId: client.id, status: "PENDING" },
    });
    expect(next.externalProjectId).toBe(newProject);
  });

  it("ação CANCELLED não é confirmável", async () => {
    const { action } = await suspended();
    await prisma.boltenProjectAction.update({
      where: { id: action.id },
      data: { status: "CANCELLED", cancelReason: "SYSTEM_STALE" },
    });
    await expect(confirmBoltenAction(input(action.id))).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("com a trava desligada a tela é só prévia: 409 e nada é gravado", async () => {
    const { action } = await suspended();
    setBoltenProjectActionsEnabledForTest(false);
    await expect(confirmBoltenAction(input(action.id))).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect((await rowOf(action.id)).status).toBe("PENDING");
  });
});

describe("data da execução", () => {
  it("futura é recusada", async () => {
    const { action } = await suspended();
    await expect(
      confirmBoltenAction(
        input(action.id, {
          appliedAt: new Date(CONFIRM_NOW.getTime() + 60 * 60 * 1000),
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect((await rowOf(action.id)).status).toBe("PENDING");
  });

  it("anterior à última ação confirmada do projeto é recusada", async () => {
    const { action, client, deal } = await suspended();
    await confirmBoltenAction(input(action.id));
    const reactivate = await payAndReopen(
      client.id,
      deal.id,
      new Date("2026-10-28T15:00:00Z"),
    );

    await expect(
      confirmBoltenAction(
        input(reactivate.id, {
          appliedAt: new Date("2026-10-26T11:00:00Z"),
          now: new Date("2026-10-28T16:00:00Z"),
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect((await rowOf(reactivate.id)).status).toBe("PENDING");
  });
});

describe("escopo", () => {
  it("outro tenant ou outro espaço não enxerga nem confirma a ação", async () => {
    const { action } = await suspended();

    await expect(
      confirmBoltenAction(input(action.id, { tenantId: "outro-tenant" })),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      confirmBoltenAction(input(action.id, { space: "outro-espaco" })),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect((await rowOf(action.id)).status).toBe("PENDING");

    const other = await listBoltenActions(
      { tenantId: "outro-tenant", space: SPACE },
      { view: "pending", page: 1 },
    );
    expect(other.items).toEqual([]);
  });
});

describe("listagem", () => {
  it("separa pendentes e histórico, com tamanho de página limitado", async () => {
    const { action, client } = await suspended();
    const pending = await listBoltenActions(
      { tenantId: TENANT, space: SPACE },
      { view: "pending", page: 1 },
    );
    expect(pending.items.find((i) => i.id === action.id)).toMatchObject({
      clientId: client.id,
      projectName: "Projeto de teste",
      status: "PENDING",
    });
    expect(pending.pageSize).toBe(20);

    await confirmBoltenAction(input(action.id));
    const history = await listBoltenActions(
      { tenantId: TENANT, space: SPACE },
      { view: "history", page: 1 },
    );
    expect(history.items.map((i) => i.id)).toContain(action.id);
    expect(history.items.length).toBeLessThanOrEqual(history.pageSize);
    const stillPending = await listBoltenActions(
      { tenantId: TENANT, space: SPACE },
      { view: "pending", page: 1 },
    );
    expect(stillPending.items.map((i) => i.id)).not.toContain(action.id);
  });
});

describe("rotas", () => {
  const post = (id: string, body: unknown) =>
    confirmRoute(
      new NextRequest(
        `http://localhost/api/painel/bolten-acoes/${id}/confirmar`,
        { method: "POST", body: JSON.stringify(body) },
      ),
      { params: Promise.resolve({ id }) },
    );
  const asAdmin = () =>
    vi
      .mocked(requireAdmin)
      .mockResolvedValue({ id: USER, name: "Admin", role: "admin" } as never);

  it("não admin recebe 403 e nada muda", async () => {
    const { action } = await suspended();
    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenError());

    expect((await post(action.id, {})).status).toBe(403);
    expect(
      (
        await listRoute(
          new NextRequest("http://localhost/api/painel/bolten-acoes"),
        )
      ).status,
    ).toBe(403);
    expect((await rowOf(action.id)).status).toBe("PENDING");
  });

  it("recusa tenantId/space no corpo", async () => {
    const { action } = await suspended();
    asAdmin();

    const response = await post(action.id, { tenantId: "x", space: "y" });

    expect(response.status).toBe(400);
    expect((await rowOf(action.id)).status).toBe("PENDING");
  });

  it("admin confirma (200), nota sanitizada, e repetir continua 200", async () => {
    const { action } = await suspended();
    asAdmin();
    // Só o Date é falseado: a rota usa o relógio real, e o ciclo precisa
    // enxergar o cliente suspenso.
    vi.useFakeTimers({ toFake: ["Date"], now: CONFIRM_NOW });

    const body = {
      appliedAt: APPLIED_AT.toISOString(),
      note: "<b>ok</b> feito",
    };
    const first = await post(action.id, body);
    const second = await post(action.id, body);

    expect(first.status).toBe(200);
    expect((await first.json()).action).toMatchObject({
      status: "APPLIED",
      note: "ok feito",
    });
    expect(second.status).toBe(200);
    expect((await second.json()).alreadyApplied).toBe(true);
  });

  it("lista aceita view e devolve a página", async () => {
    await suspended();
    asAdmin();
    const response = await listRoute(
      new NextRequest(
        "http://localhost/api/painel/bolten-acoes?view=history&page=1",
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      view: "history",
      page: 1,
      pageSize: 20,
    });
  });
});
