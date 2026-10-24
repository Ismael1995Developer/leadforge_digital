/**
 * Executor automático do Provider Framework (PR 5A.7) contra o Postgres de
 * teste, SEMPRE com adapters fake (nenhuma chamada externa real). Cobre as
 * quatro operações, retry (429/Retry-After/rede), resultado incerto, lease
 * vencido, escalada, execução duplicada, independência entre providers,
 * orçamento e a rota do cron.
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
import type { IntegrationPlatform } from "@prisma/client";
import { NextRequest } from "next/server";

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

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { POST as cronRoute } from "@/app/api/cron/provedores-operacoes/route";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import { resolveLifecyclePipeline } from "@backend/lib/ciclo-vida/repository";
import { LIFECYCLE_PIPELINE_STAGES } from "@backend/lib/ciclo-vida/types";
import { ProviderError } from "./errors";
import { EXECUTOR_MAX_ATTEMPTS, runProviderExecutor } from "./executor";
import { syncProviderOperationsForClient } from "./sync";
import { FIXTURE_PLATFORM, makeFixtureProviders } from "./testing/fakes";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing" as const;
const DAY = 86_400_000;
const TRIAL_END = new Date("2026-10-20T16:00:00Z");
const AT = {
  trial: new Date("2026-10-18T15:00:00Z"),
  active: new Date("2026-10-24T15:00:00Z"),
  suspended: new Date("2026-10-26T15:00:00Z"),
};

const f = makeFixtureProviders();
const Y = FIXTURE_PLATFORM.Y_API as IntegrationPlatform;
const Z = FIXTURE_PLATFORM.Z_HYBRID as IntegrationPlatform;
const P = FIXTURE_PLATFORM.POSTIZ_LIKE as IntegrationPlatform;
const ALL = new Set<string>([Y, Z, P]);

const created = {
  clientIds: [] as string[],
  dealIds: [] as string[],
  addonIds: [] as string[],
};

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
  for (const h of [f.y_handle, f.z_handle, f.postizLike_handle]) {
    h.calls.length = 0;
    h.remote.clear();
    h.setConfigured(true);
    for (const m of [
      "provision",
      "suspend",
      "reactivate",
      "cancel",
      "readStatus",
    ] as const) {
      h.failAlways(m, null);
    }
  }
});

afterEach(async () => {
  vi.unstubAllEnvs();
  const { clientIds, dealIds, addonIds } = created;
  const invoiceIds = (
    await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    })
  ).map((inv) => inv.id);
  await prisma.providerOperation.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      OR: [{ dealId: { in: dealIds } }, { invoiceId: { in: invoiceIds } }],
    },
  });
  await prisma.clientIntegrationLinkEvent.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.clientIntegration.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  await prisma.externalAddon.deleteMany({ where: { id: { in: addonIds } } });
  for (const list of Object.values(created)) list.length = 0;
});

async function fixture(provider: IntegrationPlatform | null = null) {
  const pipeline = await resolveLifecyclePipeline(SPACE);
  const u = randomUUID().slice(0, 8);
  const addon = provider
    ? await prisma.externalAddon.create({
        data: {
          tenantId: TENANT,
          space: SPACE,
          internalName: `Add-on ${u}`,
          commercialName: `Recurso ${u}`,
          slug: `addon-${u}`,
          provider,
          featureKey: `crm.teste_${u}`,
          costAmount: 10,
          costBillingMode: "PER_CLIENT_MONTHLY",
          targetMarginPercent: 30,
          suggestedPrice: 15,
        },
      })
    : null;
  if (addon) created.addonIds.push(addon.id);
  const suffix = randomUUID();
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente Exec ${suffix}`,
      email: `exec-${suffix}@example.com`,
      status: "LEAD",
    },
  });
  created.clientIds.push(client.id);
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `Teste ${suffix}`,
      clientId: client.id,
      pipelineId: pipeline!.pipelineId,
      stageId: pipeline!.stageBySlug.get("teste_7_dias")!.id,
      stage: "NEGOTIATION",
      estimatedValue: 197,
      trialStartedAt: new Date(TRIAL_END.getTime() - 7 * DAY),
      trialEndsAt: TRIAL_END,
      metadata: {
        purchase: {
          version: 1,
          price: 197,
          pricePeriod: "MONTHLY",
          addons: addon
            ? [
                {
                  externalAddonId: addon.id,
                  commercialName: "Recurso",
                  featureKey: addon.featureKey,
                  sourceType: "COMBO",
                  sourceId: "combo-1",
                  saleMode: "INCLUDED",
                  quantity: 1,
                  saleBillingPeriod: "MONTHLY",
                },
              ]
            : [],
        },
      },
    },
  });
  created.dealIds.push(deal.id);
  return { client, deal };
}

const invoice = (
  clientId: string,
  status: "PENDING" | "PAID",
  dueDay = "2026-10-23",
) =>
  prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId,
      type: "RECEIVABLE",
      description: "Mensalidade",
      amount: 197,
      dueDate: new Date(`${dueDay}T00:00:00Z`),
      status,
      ...(status === "PAID" ? { paidAt: AT.active } : {}),
    },
  });

const bind = (clientId: string, platform: IntegrationPlatform, ref: string) =>
  prisma.clientIntegration.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId,
      platform,
      externalId: ref,
      status: "CONNECTED",
    },
  });

const planner = (clientId: string, now: Date) =>
  syncProviderOperationsForClient({
    tenantId: TENANT,
    space: SPACE,
    clientId,
    now,
    registry: f.registry,
    enabled: ALL,
  });

const ops = (clientId: string) =>
  prisma.providerOperation.findMany({
    where: { clientId },
    orderBy: { sequence: "asc" },
  });
const only = async (clientId: string) => (await ops(clientId))[0];

const run = (now: Date, over: Record<string, unknown> = {}) =>
  runProviderExecutor({
    space: SPACE,
    clock: () => now,
    registry: f.registry,
    enabled: ALL,
    ...over,
  });

/** Cliente com conta ligada, suspenso pelos fatos, SUSPEND API pendente. */
async function suspendedClient(platform: IntegrationPlatform, ref: string) {
  const { client } = await fixture(null);
  await bind(client.id, platform, ref);
  await invoice(client.id, "PENDING");
  await planner(client.id, AT.suspended);
  const op = await only(client.id);
  expect(op).toMatchObject({
    kind: "SUSPEND",
    status: "PENDING",
    executionMode: "API",
    platform,
  });
  return { client, op };
}

const err = (
  code: ConstructorParameters<typeof ProviderError>[0]["code"],
  extra: { retryable?: boolean; retryAfterSeconds?: number | null } = {},
) => new ProviderError({ code, ...extra });

describe("as quatro operações API", () => {
  it("PROVISION → SUSPEND → REACTIVATE → CANCEL, cada uma com a chave de idempotência = id da operação", async () => {
    // PROVISION (teste grátis, conta nova).
    const { client } = await fixture(Y);
    await planner(client.id, AT.trial);
    const provision = await only(client.id);
    const r1 = await run(AT.trial);
    expect(r1.applied).toBe(1);
    const afterProvision = await only(client.id);
    expect(afterProvision).toMatchObject({
      status: "APPLIED",
      confirmedById: null,
      leaseUntil: null,
      attempts: 1,
    });
    expect(afterProvision.externalRef).toMatch(/^y-\d+$/);
    const integration = await prisma.clientIntegration.findFirstOrThrow({
      where: { clientId: client.id, platform: Y },
    });
    expect(integration).toMatchObject({
      externalId: afterProvision.externalRef,
      status: "CONNECTED",
    });
    expect(
      await prisma.clientIntegrationLinkEvent.count({
        where: { clientId: client.id, kind: "LINKED" },
      }),
    ).toBe(1);
    expect(f.y_handle.calls).toEqual([
      { method: "provision", externalRef: null, idempotencyKey: provision.id },
    ]);

    // SUSPEND (fatura vencida, cliente que ainda não pagou nada → D+3).
    await invoice(client.id, "PENDING");
    await planner(client.id, AT.suspended);
    const suspend = (await ops(client.id)).find((o) => o.status === "PENDING")!;
    expect(suspend.kind).toBe("SUSPEND");
    await run(AT.suspended);
    expect(f.y_handle.remote.get(afterProvision.externalRef!)).toBe("OFF");

    // REACTIVATE (pagou).
    await prisma.invoice.updateMany({
      where: { clientId: client.id },
      data: { status: "PAID", paidAt: AT.suspended },
    });
    await planner(client.id, AT.suspended);
    const reactivate = (await ops(client.id)).find(
      (o) => o.status === "PENDING",
    )!;
    expect(reactivate.kind).toBe("REACTIVATE");
    await run(AT.suspended);
    expect(f.y_handle.remote.get(afterProvision.externalRef!)).toBe("ON");

    // CANCEL (cliente cancelou).
    await prisma.client.update({
      where: { id: client.id },
      data: { status: "CANCELLED" },
    });
    await planner(client.id, AT.suspended);
    const cancel = (await ops(client.id)).find((o) => o.status === "PENDING")!;
    expect(cancel.kind).toBe("CANCEL");
    await run(AT.suspended);
    expect(f.y_handle.remote.get(afterProvision.externalRef!)).toBe(
      "TERMINATED",
    );

    expect((await ops(client.id)).map((o) => [o.kind, o.status])).toEqual([
      ["PROVISION", "APPLIED"],
      ["SUSPEND", "APPLIED"],
      ["REACTIVATE", "APPLIED"],
      ["CANCEL", "APPLIED"],
    ]);
    expect(f.y_handle.calls.map((c) => [c.method, c.idempotencyKey])).toEqual([
      ["provision", provision.id],
      ["suspend", suspend.id],
      ["reactivate", reactivate.id],
      ["cancel", cancel.id],
    ]);
  });

  it("operação MANUAL nunca é executada pelo executor", async () => {
    const { client } = await fixture(null);
    await bind(client.id, Z, "acct-z");
    await invoice(client.id, "PENDING");
    await planner(client.id, AT.suspended);
    expect(await only(client.id)).toMatchObject({
      kind: "SUSPEND",
      executionMode: "MANUAL",
    });
    const out = await run(AT.suspended);
    expect(out.applied).toBe(0);
    expect(f.z_handle.calls).toHaveLength(0);
  });

  it("trava vazia: nada é lido nem chamado", async () => {
    const { op } = await suspendedClient(Y, "acct-1");
    const out = await run(AT.suspended, { enabled: new Set() });
    expect(out.skipped).toBe("disabled");
    expect(f.y_handle.calls).toHaveLength(0);
    expect(
      (
        await prisma.providerOperation.findUniqueOrThrow({
          where: { id: op.id },
        })
      ).attempts,
    ).toBe(0);
  });
});

describe("retry", () => {
  it("429 com Retry-After: reagenda no horário do provider, sem gastar a vez de outro", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    f.y_handle.failNext(
      "suspend",
      err("RATE_LIMIT", { retryable: true, retryAfterSeconds: 45 }),
    );
    const r = await run(AT.suspended);
    expect(r.retried).toBe(1);
    const op = await only(client.id);
    expect(op).toMatchObject({
      status: "PENDING",
      attempts: 1,
      leaseUntil: null,
      lastErrorCode: "RATE_LIMIT",
      outcomeUnknown: false,
    });
    expect(op.nextAttemptAt).toEqual(new Date(AT.suspended.getTime() + 45_000));

    // Antes do horário: nem chama.
    await run(new Date(AT.suspended.getTime() + 30_000));
    expect(f.y_handle.calls).toHaveLength(1);
    // No horário: aplica.
    await run(new Date(AT.suspended.getTime() + 46_000));
    expect(f.y_handle.calls).toHaveLength(2);
    expect((await only(client.id)).status).toBe("APPLIED");
  });

  it("erro de rede repetível usa o backoff (30 s, 60 s…) e, na 5ª falha, vai para o operador", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    f.y_handle.failAlways("suspend", err("NETWORK_ERROR", { retryable: true }));
    let now = AT.suspended;
    const delays: number[] = [];
    for (let attempt = 1; attempt < EXECUTOR_MAX_ATTEMPTS; attempt += 1) {
      await run(now);
      const op = await only(client.id);
      expect(op.attempts).toBe(attempt);
      delays.push((op.nextAttemptAt!.getTime() - now.getTime()) / 1000);
      now = new Date(op.nextAttemptAt!.getTime() + 1000);
    }
    expect(delays).toEqual([30, 60, 120, 240]);
    const last = await run(now);
    expect(last.escalated).toBe(1);
    const op = await only(client.id);
    expect(op).toMatchObject({
      status: "PENDING",
      attempts: 5,
      lastErrorCode: "NETWORK_ERROR",
      nextAttemptAt: null,
      leaseUntil: null,
    });
    expect(op.escalatedAt).toEqual(now);
    // Escalada: o executor não toca mais.
    const calls = f.y_handle.calls.length;
    await run(new Date(now.getTime() + 10 * DAY));
    expect(f.y_handle.calls).toHaveLength(calls);
    // E aparece na trilha.
    expect(
      await prisma.commercialFlowEvent.count({
        where: { type: "provider.operation_escalated", dealId: op.dealId },
      }),
    ).toBe(1);
  });

  it("o atraso nunca passa de 1 hora", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    f.y_handle.failNext(
      "suspend",
      err("RATE_LIMIT", { retryable: true, retryAfterSeconds: 3600 }),
    );
    await run(AT.suspended);
    expect((await only(client.id)).nextAttemptAt).toEqual(
      new Date(AT.suspended.getTime() + 3600_000),
    );
  });

  it("erro que repetir não resolve (credencial recusada) escala na hora", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    f.y_handle.failNext("suspend", err("AUTH_ERROR"));
    const r = await run(AT.suspended);
    expect(r.escalated).toBe(1);
    expect(await only(client.id)).toMatchObject({
      attempts: 1,
      lastErrorCode: "AUTH_ERROR",
    });
    expect((await only(client.id)).escalatedAt).not.toBeNull();
  });
});

describe("resultado incerto (OUTCOME_UNKNOWN)", () => {
  it("escrita incerta NUNCA é repetida às cegas; sem prova, vai para o operador", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    // O provider não sabe dizer o estado (conta ausente no fake).
    f.y_handle.failNext("suspend", err("OUTCOME_UNKNOWN"));
    const r = await run(AT.suspended);
    expect(r.outcomeUnknown).toBe(1);
    expect(await only(client.id)).toMatchObject({
      outcomeUnknown: true,
      leaseUntil: null,
      lastErrorCode: "OUTCOME_UNKNOWN",
    });

    const again = await run(new Date(AT.suspended.getTime() + 3600_000));
    expect(again.escalated).toBe(1);
    expect(f.y_handle.calls.filter((c) => c.method === "suspend")).toHaveLength(
      1,
    );
    expect(await only(client.id)).toMatchObject({ outcomeUnknown: true });
    expect((await only(client.id)).escalatedAt).not.toBeNull();
    // Daí em diante, nada mais é chamado.
    await run(new Date(AT.suspended.getTime() + 2 * DAY));
    expect(f.y_handle.calls.filter((c) => c.method === "suspend")).toHaveLength(
      1,
    );
  });

  it("READ_STATUS prova que APLICOU: vira APPLIED sem repetir a escrita", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    f.y_handle.failNext("suspend", err("OUTCOME_UNKNOWN"));
    await run(AT.suspended);
    f.y_handle.remote.set("acct-1", "OFF"); // o provider aplicou de fato
    const r = await run(new Date(AT.suspended.getTime() + 60_000));
    expect(r.verified).toBe(1);
    expect(await only(client.id)).toMatchObject({
      status: "APPLIED",
      outcomeUnknown: false,
      confirmedById: null,
    });
    expect(f.y_handle.calls.filter((c) => c.method === "suspend")).toHaveLength(
      1,
    );
  });

  it("READ_STATUS prova que NÃO aplicou: limpa a dúvida e tenta de novo uma vez", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    f.y_handle.failNext("suspend", err("OUTCOME_UNKNOWN"));
    await run(AT.suspended);
    f.y_handle.remote.set("acct-1", "ON"); // continua ligada: a escrita não ocorreu
    await run(new Date(AT.suspended.getTime() + 60_000));
    expect(f.y_handle.calls.filter((c) => c.method === "suspend")).toHaveLength(
      2,
    );
    expect((await only(client.id)).status).toBe("APPLIED");
  });

  it("PROVISION incerto (sem id para ler) nunca reenvia o POST", async () => {
    const { client } = await fixture(Y);
    await planner(client.id, AT.trial);
    f.y_handle.failNext("provision", err("OUTCOME_UNKNOWN"));
    await run(AT.trial);
    await run(new Date(AT.trial.getTime() + 3600_000));
    await run(new Date(AT.trial.getTime() + 2 * DAY));
    expect(
      f.y_handle.calls.filter((c) => c.method === "provision"),
    ).toHaveLength(1);
    expect(await only(client.id)).toMatchObject({
      status: "PENDING",
      outcomeUnknown: true,
    });
    expect(
      await prisma.clientIntegration.count({ where: { clientId: client.id } }),
    ).toBe(0);
  });

  it("id de conta ilegível devolvido pelo provider vira resultado incerto (a conta pode existir)", async () => {
    const { client } = await fixture(Y);
    await planner(client.id, AT.trial);
    const original = f.y_handle.adapter.provision!;
    f.y_handle.adapter.provision = async (profile, ctx) => {
      await original(profile, ctx);
      return { externalRef: "../etc/passwd" };
    };
    try {
      await run(AT.trial);
    } finally {
      f.y_handle.adapter.provision = original;
    }
    expect(await only(client.id)).toMatchObject({
      outcomeUnknown: true,
      status: "PENDING",
      externalRef: null,
    });
    expect(
      await prisma.clientIntegration.count({ where: { clientId: client.id } }),
    ).toBe(0);
  });

  it("erro inesperado (não ProviderError) do adapter também é tratado como incerto", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    const original = f.y_handle.adapter.suspend!;
    f.y_handle.adapter.suspend = async () => {
      throw new TypeError("bug do adapter");
    };
    try {
      await run(AT.suspended);
    } finally {
      f.y_handle.adapter.suspend = original;
    }
    expect(await only(client.id)).toMatchObject({ outcomeUnknown: true });
  });
});

describe("lease", () => {
  it("lease VENCIDO vira resultado incerto — nunca simplesmente repete o POST", async () => {
    const { client } = await fixture(Y);
    await planner(client.id, AT.trial);
    // O processo morreu durante a chamada: lease gravado e já vencido.
    await prisma.providerOperation.updateMany({
      where: { clientId: client.id },
      data: {
        leaseUntil: new Date(AT.trial.getTime() - 1000),
        attempts: 1,
        nextAttemptAt: null,
      },
    });
    const r = await run(AT.trial);
    expect(r.recoveredExpiredLeases).toBe(1);
    expect(f.y_handle.calls).toHaveLength(0);
    expect(await only(client.id)).toMatchObject({
      outcomeUnknown: true,
      leaseUntil: null,
      lastErrorCode: "OUTCOME_UNKNOWN",
    });
    expect(
      await prisma.commercialFlowEvent.count({
        where: {
          type: "provider.outcome_unknown",
          dealId: (await only(client.id)).dealId,
        },
      }),
    ).toBe(1);
  });

  it("lease ATIVO de outro executor: esta rodada não toca", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    await prisma.providerOperation.updateMany({
      where: { clientId: client.id },
      data: {
        leaseUntil: new Date(AT.suspended.getTime() + 60_000),
        attempts: 1,
      },
    });
    await run(AT.suspended);
    expect(f.y_handle.calls).toHaveLength(0);
    expect((await only(client.id)).attempts).toBe(1);
  });

  it("dois executores simultâneos fazem UMA só chamada (claim por CAS)", async () => {
    await suspendedClient(Y, "acct-1");
    const [a, b] = await Promise.all([run(AT.suspended), run(AT.suspended)]);
    expect(f.y_handle.calls.filter((c) => c.method === "suspend")).toHaveLength(
      1,
    );
    expect(a.applied + b.applied).toBe(1);
  });
});

describe("revalidação no claim", () => {
  it("cliente pagou depois do pedido: nada é chamado e a operação é cancelada", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    await prisma.invoice.updateMany({
      where: { clientId: client.id },
      data: { status: "PAID", paidAt: AT.suspended },
    });
    const r = await run(AT.suspended);
    expect(r.stale).toBe(1);
    expect(f.y_handle.calls).toHaveLength(0);
    expect(await only(client.id)).toMatchObject({
      status: "CANCELLED",
      cancelReason: "SYSTEM_STALE",
    });
  });
});

describe("independência entre providers", () => {
  it("3 falhas seguidas param SÓ aquele provider; os outros continuam", async () => {
    f.postizLike_handle.failAlways(
      "suspend",
      err("NETWORK_ERROR", { retryable: true }),
    );
    const postiz = [];
    for (let i = 0; i < 4; i += 1)
      postiz.push(await suspendedClient(P, `grupo-${i}`));
    const ok = await suspendedClient(Y, "acct-ok");
    const prov = await fixture(Z);
    // Teste ainda vigente na hora da rodada (senão o PROVISION estaria velho).
    await prisma.deal.update({
      where: { id: prov.deal.id },
      data: { trialEndsAt: new Date(AT.suspended.getTime() + 5 * DAY) },
    });
    await planner(prov.client.id, AT.suspended);

    const r = await run(AT.suspended);
    expect(r.stoppedProviders).toEqual([P]);
    expect(
      f.postizLike_handle.calls.filter((c) => c.method === "suspend"),
    ).toHaveLength(3);
    expect((await only(ok.client.id)).status).toBe("APPLIED");
    expect((await only(prov.client.id)).status).toBe("APPLIED"); // PROVISION do híbrido (API)
    // A 4ª operação do provider parado nem foi tentada.
    const attempted = await Promise.all(
      postiz.map(async (p) => (await only(p.client.id)).attempts),
    );
    expect(attempted.sort()).toEqual([0, 1, 1, 1]);
  });

  it("provider sem configuração: fica parado sem gastar tentativas", async () => {
    const { client } = await suspendedClient(Y, "acct-1");
    f.y_handle.setConfigured(false);
    const r = await run(AT.suspended);
    expect(r.stoppedProviders).toEqual([Y]);
    expect(f.y_handle.calls).toHaveLength(0);
    expect(await only(client.id)).toMatchObject({
      attempts: 0,
      status: "PENDING",
      leaseUntil: null,
    });
  });

  it("orçamento esgotado: para sem executar", async () => {
    await suspendedClient(Y, "acct-1");
    const r = await run(AT.suspended, { budgetMs: 0 });
    expect(r.budgetExhausted).toBe(true);
    expect(f.y_handle.calls).toHaveLength(0);
  });
});

describe("rota do cron", () => {
  const call = (headers: Record<string, string> = {}) =>
    cronRoute(
      new NextRequest("http://localhost/api/cron/provedores-operacoes", {
        method: "POST",
        headers,
      }),
    );

  it("503 sem CRON_SECRET, 401 com segredo errado, 200 com o certo (trava vazia: nada acontece)", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call()).status).toBe(503);
    vi.stubEnv("CRON_SECRET", "segredo-de-teste");
    expect((await call()).status).toBe(401);
    expect((await call({ "x-cron-secret": "errado" })).status).toBe(401);
    const ok = await call({ "x-cron-secret": "segredo-de-teste" });
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body).toMatchObject({ ok: true, applied: 0, escalated: 0 });
    expect(JSON.stringify(body)).not.toContain("segredo-de-teste");
  });
});
