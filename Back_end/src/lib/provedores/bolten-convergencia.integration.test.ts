/**
 * Convergência do Bolten (5B.1.2 shadow, 5B.1.3 cutover e rollback) com o
 * `reconcileDealLifecycle` REAL. Nenhuma chamada à Bolten; SMTP mockado.
 *
 * Linha do tempo de um cliente JÁ ATIVO (1ª mensalidade paga), política do
 * cliente ativo (carência no 1º dia, somente leitura no 4º, suspenso no 6º):
 *  - mensalidade B vence 23/10 e não é paga → 29/10: SUSPENDED;
 *  - mensalidade C vence 26/10; B paga em 30/10 → C com 4 dias: READ_ONLY;
 *  - tudo pago → ACTIVE.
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

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { ConflictError } from "@backend/lib/api-errors";
import { setBoltenProjectActionsEnabledForTest } from "@backend/lib/bolten-acoes/flag";
import { confirmBoltenAction } from "@backend/lib/bolten-acoes/operacao";
import { syncBoltenAction } from "@backend/lib/bolten-acoes/repository";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import {
  loadLifecycleFacts,
  reconcileDealLifecycle,
  resolveLifecyclePipeline,
  type LifecycleContext,
} from "@backend/lib/ciclo-vida/repository";
import { LIFECYCLE_PIPELINE_STAGES } from "@backend/lib/ciclo-vida/types";
import {
  buildBoltenParityReport,
  copyBoltenClientActions,
} from "./bolten-copia";
import {
  buildBoltenShadowReport,
  compareBoltenDecisions,
} from "./bolten-shadow";
import { setEnabledProviderPlatformsForTest } from "./flag";
import { setLegacyQueueModeForTest } from "./legacy-queue";
import { listProviderOffPeriods } from "./off-periods";
import { confirmProviderOperation } from "./operacao";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TENANT = "leadforge";
const SPACE = "marketing" as const;
const TZ = "America/Sao_Paulo";
const noon = (day: string) => new Date(`${day}T15:00:00Z`);
const SUSPENDED_AT = noon("2026-10-29");
const READ_ONLY_AT = noon("2026-10-30");
const ACTIVE_AGAIN_AT = noon("2026-10-31");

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
  vi.mocked(syncBoltenAction).mockClear();
});

afterEach(async () => {
  setLegacyQueueModeForTest("BOLTEN", undefined);
  setEnabledProviderPlatformsForTest(undefined);
  setBoltenProjectActionsEnabledForTest(undefined);
  const { clientIds, dealIds } = created;
  const invoiceIds = (
    await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((inv) => inv.id);
  await prisma.providerOperation.deleteMany({
    where: { clientId: { in: clientIds } },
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
  await prisma.clientIntegration.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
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
const reconcile = async (dealId: string, now: Date) =>
  reconcileDealLifecycle(dealId, await context(now));

/** Cliente ativo (1ª mensalidade paga) com projeto Bolten vinculado. */
async function clienteAtivo() {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  const suffix = randomUUID();
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente Bolten ${suffix}`,
      email: `bolten-${suffix}@example.com`,
      status: "ACTIVE",
    },
  });
  created.clientIds.push(client.id);
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `Bolten ${suffix}`,
      clientId: client.id,
      pipelineId: pipeline!.pipelineId,
      stageId: pipeline!.stageBySlug.get("ativo")!.id,
      stage: "WON",
      estimatedValue: 197,
    },
  });
  created.dealIds.push(deal.id);
  const projectId = `proj-${suffix}`;
  const integration = await prisma.clientIntegration.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId: client.id,
      platform: "BOLTEN",
      externalId: projectId,
      status: "CONNECTED",
    },
  });
  const invoice = (description: string, dueDay: string, paid: boolean) =>
    prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        type: "RECEIVABLE",
        description,
        amount: 197,
        dueDate: new Date(`${dueDay}T00:00:00Z`),
        status: paid ? "PAID" : "PENDING",
        ...(paid ? { paidAt: new Date(`${dueDay}T12:00:00Z`) } : {}),
      },
    });
  await invoice("Mensalidade A", "2026-09-23", true);
  const b = await invoice("Mensalidade B", "2026-10-23", false);
  return { client, deal, projectId, integration, b, invoice };
}

const pay = (invoiceId: string, at: Date) =>
  prisma.invoice.update({
    where: { id: invoiceId },
    data: { status: "PAID", paidAt: at },
  });

const legacyRows = (clientId: string) =>
  prisma.boltenProjectAction.findMany({
    where: { clientId },
    orderBy: { sequence: "asc" },
  });
const frameworkRows = (clientId: string) =>
  prisma.providerOperation.findMany({
    where: { clientId, platform: "BOLTEN" },
    orderBy: { sequence: "asc" },
  });

async function applyLegacyPending(clientId: string, at: Date) {
  const [pending] = (await legacyRows(clientId)).filter(
    (r) => r.status === "PENDING",
  );
  expect(pending).toBeTruthy();
  await prisma.boltenProjectAction.update({
    where: { id: pending.id },
    data: { status: "APPLIED", appliedAt: at, confirmedAt: at },
  });
  return pending;
}

async function factsOf(dealId: string, now: Date) {
  const facts = await loadLifecycleFacts(prisma, await context(now), dealId);
  return facts?.derived ?? null;
}

describe("shadow (5B.1.2): a legada grava, o framework só decide", () => {
  it("decisões iguais na suspensão; divergência CONHECIDA em somente leitura com o projeto OFF", async () => {
    setLegacyQueueModeForTest("BOLTEN", "shadow");
    setBoltenProjectActionsEnabledForTest(true);
    const c = await clienteAtivo();

    const suspended = await reconcile(c.deal.id, SUSPENDED_AT);
    expect(suspended.to).toBe("SUSPENDED");
    expect(
      (await legacyRows(c.client.id)).map((r) => [r.action, r.status]),
    ).toEqual([["DEACTIVATE_PROJECT", "PENDING"]]);
    // O planner novo NÃO grava em shadow.
    expect(await frameworkRows(c.client.id)).toEqual([]);

    const scope = { tenantId: TENANT, space: SPACE, clientId: c.client.id };
    // Antes de a legada gravar, as duas decidem igual: abrir a suspensão.
    await prisma.boltenProjectAction.deleteMany({
      where: { clientId: c.client.id },
    });
    const before = await compareBoltenDecisions(prisma, scope, {
      dealId: c.deal.id,
      lifecycle: "SUSPENDED",
    });
    expect(before).toMatchObject({
      classification: "MATCH",
      legacy: { create: "SUSPEND", cancel: null },
      framework: { create: "SUSPEND", cancel: null },
    });
    await reconcile(c.deal.id, SUSPENDED_AT);
    await applyLegacyPending(c.client.id, SUSPENDED_AT);

    // Paga B; C (vence 26/10) com 4 dias → SOMENTE LEITURA, projeto OFF.
    await c.invoice("Mensalidade C", "2026-10-26", false);
    await pay(c.b.id, READ_ONLY_AT);
    const readOnly = await reconcile(c.deal.id, READ_ONLY_AT);
    expect(readOnly.to).toBe("READ_ONLY");
    // A legada religa (cria a reativação)…
    expect(
      (await legacyRows(c.client.id)).map((r) => [r.action, r.status]),
    ).toEqual([
      ["DEACTIVATE_PROJECT", "APPLIED"],
      ["REACTIVATE_PROJECT", "PENDING"],
    ]);
    // …o framework mantém OFF até o pagamento (decisão aprovada, não é bug).
    const known = await compareBoltenDecisions(prisma, scope, {
      dealId: c.deal.id,
      lifecycle: await factsOf(c.deal.id, READ_ONLY_AT),
    });
    expect(known).toMatchObject({
      lifecycle: "READ_ONLY",
      appliedOff: true,
      classification: "KNOWN_KEEP_OFF",
      framework: { create: null, cancel: "SYSTEM_STALE" },
    });
    expect(await frameworkRows(c.client.id)).toEqual([]);

    const report = await buildBoltenShadowReport(
      { tenantId: TENANT, space: SPACE },
      READ_ONLY_AT,
    );
    const mine = report.items.find((item) => item.clientId === c.client.id);
    expect(mine?.classification).toBe("KNOWN_KEEP_OFF");
  });
});

describe("cutover (5B.1.3): BOLTEN_QUEUE=framework", () => {
  it("o ciclo não chama mais a sync legada; a fila genérica opera o Bolten, com a cópia em dia", async () => {
    const c = await clienteAtivo();
    // Histórico legado: desligado e religado em setembro.
    for (const [sequence, action, day] of [
      [1, "DEACTIVATE_PROJECT", "2026-09-01"],
      [2, "REACTIVATE_PROJECT", "2026-09-05"],
    ] as const) {
      await prisma.boltenProjectAction.create({
        data: {
          tenantId: TENANT,
          space: SPACE,
          clientId: c.client.id,
          dealId: c.deal.id,
          integrationId: c.integration.id,
          externalProjectId: c.projectId,
          action,
          status: "APPLIED",
          sequence,
          requestedAt: noon(day),
          reason: action === "DEACTIVATE_PROJECT" ? "SUSPENDED" : "ACTIVE",
          dedupKey: `${c.client.id}:${sequence}`,
          appliedAt: noon(day),
          confirmedAt: noon(day),
        },
      });
    }
    setLegacyQueueModeForTest("BOLTEN", "framework");
    setEnabledProviderPlatformsForTest(["BOLTEN"]);
    setBoltenProjectActionsEnabledForTest(true);

    const suspended = await reconcile(c.deal.id, SUSPENDED_AT);
    expect(suspended.to).toBe("SUSPENDED");
    expect(vi.mocked(syncBoltenAction)).not.toHaveBeenCalled();
    // Legada intacta (só as duas ações antigas)…
    expect(await legacyRows(c.client.id)).toHaveLength(2);
    // …e a genérica com as cópias + a suspensão nova, na sequence seguinte.
    const ops = await frameworkRows(c.client.id);
    expect(
      ops.map((o) => [o.sequence, o.kind, o.status, o.executionMode]),
    ).toEqual([
      [1, "SUSPEND", "APPLIED", "MANUAL"],
      [2, "REACTIVATE", "APPLIED", "MANUAL"],
      [3, "SUSPEND", "PENDING", "MANUAL"],
    ]);
    expect(ops[2].dedupKey).toBe(`BOLTEN:${c.client.id}:3`);

    // A confirmação antiga responde 409; a genérica aplica.
    const legacyPending = await prisma.boltenProjectAction.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: c.client.id,
        dealId: c.deal.id,
        integrationId: c.integration.id,
        externalProjectId: c.projectId,
        action: "DEACTIVATE_PROJECT",
        status: "CANCELLED",
        sequence: 99,
        requestedAt: noon("2026-09-10"),
        reason: "SUSPENDED",
        dedupKey: `${c.client.id}:99`,
        cancelledAt: noon("2026-09-11"),
        cancelReason: "SYSTEM_STALE",
      },
    });
    await expect(
      confirmBoltenAction({
        tenantId: TENANT,
        space: SPACE,
        actionId: legacyPending.id,
        userId: "user-teste",
        note: null,
      }),
    ).rejects.toThrow(ConflictError);
    await prisma.boltenProjectAction.delete({
      where: { id: legacyPending.id },
    });

    const confirmed = await confirmProviderOperation({
      tenantId: TENANT,
      space: SPACE,
      operationId: ops[2].id,
      userId: "user-teste",
      appliedAt: SUSPENDED_AT,
      note: null,
      now: SUSPENDED_AT,
    });
    expect(confirmed.operation.status).toBe("APPLIED");

    // Decisão 1: somente leitura com o projeto OFF → o framework MANTÉM OFF.
    await c.invoice("Mensalidade C", "2026-10-26", false);
    await pay(c.b.id, READ_ONLY_AT);
    const readOnly = await reconcile(c.deal.id, READ_ONLY_AT);
    expect(readOnly.to).toBe("READ_ONLY");
    expect(
      (await frameworkRows(c.client.id)).filter((o) => o.status === "PENDING"),
    ).toEqual([]);

    // Tudo pago → ACTIVE → reativação pedida na fila genérica.
    await prisma.invoice.updateMany({
      where: { clientId: c.client.id, status: "PENDING" },
      data: { status: "PAID", paidAt: ACTIVE_AGAIN_AT },
    });
    const active = await reconcile(c.deal.id, ACTIVE_AGAIN_AT);
    expect(active.to).toBe("ACTIVE");
    expect(
      (await frameworkRows(c.client.id))
        .filter((o) => o.status === "PENDING")
        .map((o) => [o.sequence, o.kind]),
    ).toEqual([[4, "REACTIVATE"]]);

    // Dias OFF: setembro (legado copiado) + o desligamento novo, sem duplicar.
    expect(
      await listProviderOffPeriods(
        { tenantId: TENANT, space: SPACE, clientId: c.client.id },
        "BOLTEN",
      ),
    ).toEqual([
      {
        externalRef: c.projectId,
        offFrom: noon("2026-09-01"),
        offUntil: noon("2026-09-05"),
      },
      { externalRef: c.projectId, offFrom: SUSPENDED_AT, offUntil: null },
    ]);
  });

  it("BOLTEN_QUEUE=framework sem BOLTEN na trava segue legacy (nunca meio cutover)", async () => {
    setLegacyQueueModeForTest("BOLTEN", "framework");
    setEnabledProviderPlatformsForTest([]);
    setBoltenProjectActionsEnabledForTest(true);
    const c = await clienteAtivo();
    await reconcile(c.deal.id, SUSPENDED_AT);
    expect(vi.mocked(syncBoltenAction)).toHaveBeenCalled();
    expect((await legacyRows(c.client.id)).map((r) => r.action)).toEqual([
      "DEACTIVATE_PROJECT",
    ]);
    expect(await frameworkRows(c.client.id)).toEqual([]);
  });
});

describe("rollback: framework → legacy", () => {
  it("a legada enxerga o que o framework aplicou, continua a sequence e a cópia não colide", async () => {
    const c = await clienteAtivo();
    setLegacyQueueModeForTest("BOLTEN", "framework");
    setEnabledProviderPlatformsForTest(["BOLTEN"]);
    setBoltenProjectActionsEnabledForTest(true);
    await reconcile(c.deal.id, SUSPENDED_AT);
    const [suspend] = await frameworkRows(c.client.id);
    await confirmProviderOperation({
      tenantId: TENANT,
      space: SPACE,
      operationId: suspend.id,
      userId: "user-teste",
      appliedAt: SUSPENDED_AT,
      note: null,
      now: SUSPENDED_AT,
    });

    // ROLLBACK.
    setLegacyQueueModeForTest("BOLTEN", "legacy");
    await prisma.invoice.updateMany({
      where: { clientId: c.client.id, status: "PENDING" },
      data: { status: "PAID", paidAt: ACTIVE_AGAIN_AT },
    });
    const active = await reconcile(c.deal.id, ACTIVE_AGAIN_AT);
    expect(active.to).toBe("ACTIVE");
    // A legada sabe que o projeto está OFF (aplicado pelo framework) e pede a
    // reativação — na sequence seguinte às duas filas.
    expect(
      (await legacyRows(c.client.id)).map((r) => [
        r.sequence,
        r.action,
        r.status,
      ]),
    ).toEqual([[2, "REACTIVATE_PROJECT", "PENDING"]]);

    const copy = await prisma.$transaction((tx) =>
      copyBoltenClientActions(tx, {
        tenantId: TENANT,
        space: SPACE,
        clientId: c.client.id,
      }),
    );
    expect(copy.conflicts.filter((x) => x.clientId === c.client.id)).toEqual(
      [],
    );
    const parity = await buildBoltenParityReport({
      tenantId: TENANT,
      space: SPACE,
    });
    expect(parity.native.filter((n) => n.clientId === c.client.id)).toEqual([
      expect.objectContaining({ sequence: 1 }),
    ]);
    expect(parity.missing.filter((m) => m.clientId === c.client.id)).toEqual(
      [],
    );

    // Confirmada a reativação na legada: período OFF fechado, sem duplicidade.
    await applyLegacyPending(c.client.id, ACTIVE_AGAIN_AT);
    expect(
      await listProviderOffPeriods(
        { tenantId: TENANT, space: SPACE, clientId: c.client.id },
        "BOLTEN",
      ),
    ).toEqual([
      {
        externalRef: c.projectId,
        offFrom: SUSPENDED_AT,
        offUntil: ACTIVE_AGAIN_AT,
      },
    ]);
  });

  it("pendência que o framework deixou aberta é cancelada pelo sistema; a legada decide do zero", async () => {
    const c = await clienteAtivo();
    setLegacyQueueModeForTest("BOLTEN", "framework");
    setEnabledProviderPlatformsForTest(["BOLTEN"]);
    setBoltenProjectActionsEnabledForTest(true);
    await reconcile(c.deal.id, SUSPENDED_AT);
    expect(
      (await frameworkRows(c.client.id)).map((o) => [o.sequence, o.status]),
    ).toEqual([[1, "PENDING"]]);

    setLegacyQueueModeForTest("BOLTEN", "legacy");
    await reconcile(c.deal.id, new Date("2026-10-29T18:00:00Z"));
    expect(
      (await frameworkRows(c.client.id)).map((o) => [
        o.sequence,
        o.status,
        o.cancelReason,
      ]),
    ).toEqual([[1, "CANCELLED", "SYSTEM_STALE"]]);
    expect(
      (await legacyRows(c.client.id)).map((r) => [
        r.sequence,
        r.action,
        r.status,
      ]),
    ).toEqual([[2, "DEACTIVATE_PROJECT", "PENDING"]]);
    const copy = await prisma.$transaction((tx) =>
      copyBoltenClientActions(tx, {
        tenantId: TENANT,
        space: SPACE,
        clientId: c.client.id,
      }),
    );
    expect(copy.conflicts.filter((x) => x.clientId === c.client.id)).toEqual(
      [],
    );
  });
});
