/**
 * Pausa de publicação Postiz pelo ciclo de vida (5B.6) contra o Postgres de
 * teste: trava vazia = efeito zero; suspenso/cancelado não sai (nem pelo
 * dispatcher, nem por "Publicar agora", nem por "Tentar novamente"); a fila
 * não passa fome; reativado, o que venceu há mais de 24 h vai para revisão.
 * Jornada completa com o `reconcileDealLifecycle` REAL, o planner e o
 * executor (adapter interno, SEM rede). SMTP mockado; nenhum post é enviado.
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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...real,
    sendEmail: vi.fn().mockResolvedValue({ success: true, messageId: "m" }),
  };
});

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { ConflictError } from "@backend/lib/api-errors";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import {
  reconcileDealLifecycle,
  resolveLifecyclePipeline,
} from "@backend/lib/ciclo-vida/repository";
import { LIFECYCLE_PIPELINE_STAGES } from "@backend/lib/ciclo-vida/types";
import { runProviderExecutor } from "@backend/lib/provedores/executor";
import { setEnabledProviderPlatformsForTest } from "@backend/lib/provedores/flag";
import {
  isPostizClientPaused,
  POSTIZ_REVIEW_AFTER_PAUSE_CODE,
} from "./postiz-pausa";
import { publishPostizTextNow, retryPostizTextNow } from "./postiz-publish";
import { dispatchDuePostizJobs, listDuePostizJobs } from "./postiz-scheduler";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TENANT = "leadforge";
const SPACE = "marketing";
const HOUR = 3_600_000;
const created: string[] = [];
const dealIds: string[] = [];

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

afterEach(async () => {
  setEnabledProviderPlatformsForTest(undefined);
  const clientIds = created.splice(0);
  await prisma.providerOperation.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: { dealId: { in: dealIds } },
  });
  await prisma.emailDeliveryQueue.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.invoice.deleteMany({ where: { clientId: { in: clientIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds.splice(0) } } });
  await prisma.contentPost.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
});

/** Cliente com opt-in POSTIZ e N jobs AGENDADOS. */
async function clientePostiz(scheduled: Date[]) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Postiz ${randomUUID()}`,
      status: "ACTIVE",
    },
  });
  created.push(client.id);
  const groupId = `group-${randomUUID()}`;
  await prisma.clientIntegration.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId: client.id,
      platform: "POSTIZ",
      externalId: groupId,
      status: "CONNECTED",
      config: { publishingProvider: "POSTIZ" } as Prisma.InputJsonObject,
    },
  });
  const jobs = [];
  for (const scheduledAt of scheduled) {
    const post = await prisma.contentPost.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        date: new Date(),
        type: "POST",
        status: "APROVADO",
        channels: ["FACEBOOK"],
        description: "Texto aprovado",
      },
    });
    jobs.push(
      await prisma.socialPublicationJob.create({
        data: {
          tenantId: TENANT,
          space: SPACE,
          postId: post.id,
          clientId: client.id,
          channel: "FACEBOOK",
          scheduledAt,
        },
      }),
    );
  }
  return { client, groupId, jobs };
}

async function operacao(
  c: { client: { id: string }; groupId: string },
  kind: "SUSPEND" | "REACTIVATE",
  status: "APPLIED" | "PENDING",
  at: Date,
  sequence: number,
) {
  await prisma.providerOperation.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId: c.client.id,
      platform: "POSTIZ",
      externalRef: c.groupId,
      kind,
      executionMode: "API",
      status,
      sequence,
      requestedAt: at,
      reason: kind === "SUSPEND" ? "SUSPENDED" : "ACTIVE",
      dedupKey: `POSTIZ:${c.client.id}:${sequence}`,
      ...(status === "APPLIED"
        ? { appliedAt: at, confirmedAt: at }
        : { nextAttemptAt: at }),
    },
  });
}

const dueIds = async (limit = 50) =>
  (await listDuePostizJobs(limit)).map((j) => j.id);
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);

describe("pausa de publicação Postiz", () => {
  it("trava vazia: efeito zero — nem um cliente suspenso é pausado", async () => {
    setEnabledProviderPlatformsForTest([]);
    const c = await clientePostiz([ago(1)]);
    await operacao(c, "SUSPEND", "APPLIED", ago(2), 1);
    expect(
      await isPostizClientPaused({
        tenantId: TENANT,
        space: SPACE,
        clientId: c.client.id,
      }),
    ).toBe(false);
    expect(await dueIds()).toContain(c.jobs[0].id);
  });

  it("suspenso (aplicado ou só pedido) não é selecionado, e a fila não passa fome", async () => {
    setEnabledProviderPlatformsForTest(["POSTIZ"]);
    // 12 jobs MAIS ANTIGOS do pausado ocupariam o lote de 10 inteiro.
    const pausado = await clientePostiz(
      Array.from({ length: 12 }, (_, i) => ago(10 - i * 0.1)),
    );
    await operacao(pausado, "SUSPEND", "APPLIED", ago(20), 1);
    const pedido = await clientePostiz([ago(3)]);
    await operacao(pedido, "SUSPEND", "PENDING", ago(1), 1);
    const ativo = await clientePostiz([ago(1)]);

    const ids = await dueIds(10);
    expect(ids).toContain(ativo.jobs[0].id);
    expect(ids.some((id) => pausado.jobs.some((j) => j.id === id))).toBe(false);
    expect(ids).not.toContain(pedido.jobs[0].id);
    for (const c of [pausado, pedido]) {
      expect(
        await isPostizClientPaused({
          tenantId: TENANT,
          space: SPACE,
          clientId: c.client.id,
        }),
      ).toBe(true);
    }
  });

  it("'Publicar agora' e 'Tentar novamente' recusam cliente pausado antes de qualquer envio", async () => {
    setEnabledProviderPlatformsForTest(["POSTIZ"]);
    const c = await clientePostiz([ago(1)]);
    await operacao(c, "SUSPEND", "APPLIED", ago(2), 1);
    const publisher = { createTextPost: vi.fn() };
    const channelResolver = { listChannels: vi.fn() };
    await expect(
      publishPostizTextNow({
        jobId: c.jobs[0].id,
        tenantId: TENANT,
        space: SPACE,
        requestedById: null,
        publisher,
        channelResolver,
      }),
    ).rejects.toThrow(ConflictError);
    await prisma.socialPublicationJob.update({
      where: { id: c.jobs[0].id },
      data: { status: "FALHA", lastErrorCode: "POSTIZ_RATE_LIMIT" },
    });
    await expect(
      retryPostizTextNow({
        jobId: c.jobs[0].id,
        tenantId: TENANT,
        space: SPACE,
        requestedById: null,
        publisher,
        channelResolver,
      }),
    ).rejects.toThrow(ConflictError);
    expect(publisher.createTextPost).not.toHaveBeenCalled();
    expect(channelResolver.listChannels).not.toHaveBeenCalled();
    const job = await prisma.socialPublicationJob.findUniqueOrThrow({
      where: { id: c.jobs[0].id },
    });
    expect(job).toMatchObject({
      status: "FALHA",
      lastErrorCode: "POSTIZ_RATE_LIMIT",
    });
  });

  it("reativado: vencida há mais de 24 h vai para revisão; a recente sai normalmente", async () => {
    setEnabledProviderPlatformsForTest(["POSTIZ"]);
    const reactivatedAt = ago(1);
    const c = await clientePostiz([ago(30), ago(5)]);
    await operacao(c, "SUSPEND", "APPLIED", ago(40), 1);
    await operacao(c, "REACTIVATE", "APPLIED", reactivatedAt, 2);
    const [velha, recente] = c.jobs;

    expect(await dueIds()).toEqual(expect.arrayContaining([recente.id]));
    expect(await dueIds()).not.toContain(velha.id);
    // O dispatcher marca a velha para revisão (e não a publica).
    await dispatchDuePostizJobs(0);
    const marcada = await prisma.socialPublicationJob.findUniqueOrThrow({
      where: { id: velha.id },
    });
    expect(marcada).toMatchObject({
      status: "FALHA",
      lastErrorCode: POSTIZ_REVIEW_AFTER_PAUSE_CODE,
      attempts: 0,
    });
    const event = await prisma.socialPublicationJobEvent.findFirst({
      where: { jobId: velha.id },
    });
    expect(event).toMatchObject({
      type: "FAILED",
      errorCode: POSTIZ_REVIEW_AFTER_PAUSE_CODE,
    });
    const intacta = await prisma.socialPublicationJob.findUniqueOrThrow({
      where: { id: recente.id },
    });
    expect(intacta.status).toBe("AGENDADO");
  });
});

describe("jornada: ciclo de vida → planner → executor interno → publicação", () => {
  it("SUSPENDED pausa sem chamada externa; pagou: reativa e o atrasado vai para revisão", async () => {
    setEnabledProviderPlatformsForTest(["POSTIZ"]);
    const pipeline = await resolveLifecyclePipeline(SPACE);
    // Datas no passado real: o dispatcher compara com o now() do banco.
    const suspendedAt = ago(3);
    const reactivatedAt = ago(1);
    const dayKey = (d: Date, days: number) =>
      new Date(d.getTime() - days * 24 * HOUR).toISOString().slice(0, 10);
    const c = await clientePostiz([
      new Date(reactivatedAt.getTime() - 30 * HOUR),
      new Date(reactivatedAt.getTime() - 2 * HOUR),
    ]);
    const deal = await prisma.deal.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: "Postiz ciclo",
        clientId: c.client.id,
        pipelineId: pipeline!.pipelineId,
        stageId: pipeline!.stageBySlug.get("ativo")!.id,
        stage: "WON",
      },
    });
    dealIds.push(deal.id);
    for (const [due, paid] of [
      [dayKey(suspendedAt, 40), true],
      [dayKey(suspendedAt, 8), false],
    ] as const) {
      await prisma.invoice.create({
        data: {
          tenantId: TENANT,
          space: SPACE,
          clientId: c.client.id,
          type: "RECEIVABLE",
          description: "Mensalidade",
          amount: 197,
          dueDate: new Date(`${due}T00:00:00Z`),
          status: paid ? "PAID" : "PENDING",
          ...(paid ? { paidAt: new Date(`${due}T12:00:00Z`) } : {}),
        },
      });
    }
    const ctx = (now: Date) => ({
      tenantId: TENANT,
      space: SPACE as "marketing",
      now,
      timeZone: "America/Sao_Paulo",
      pipeline: pipeline!,
    });
    const executor = async (at: Date) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      try {
        return await runProviderExecutor({ space: SPACE, clock: () => at });
      } finally {
        // Adapter interno: o executor não fala com o Postiz.
        expect(fetchSpy).not.toHaveBeenCalled();
        fetchSpy.mockRestore();
      }
    };

    expect((await reconcileDealLifecycle(deal.id, ctx(suspendedAt))).to).toBe(
      "SUSPENDED",
    );
    const scope = { tenantId: TENANT, space: SPACE, clientId: c.client.id };
    expect(await isPostizClientPaused(scope)).toBe(true); // já pedido
    expect((await executor(suspendedAt)).applied).toBeGreaterThanOrEqual(1);
    const [suspend] = await prisma.providerOperation.findMany({
      where: { clientId: c.client.id },
    });
    expect(suspend).toMatchObject({
      kind: "SUSPEND",
      status: "APPLIED",
      executionMode: "API",
    });
    expect(await isPostizClientPaused(scope)).toBe(true);
    expect(await dueIds()).not.toContain(c.jobs[1].id);
    // ClientIntegration intacto: a pausa é estado do framework, não do vínculo.
    const link = await prisma.clientIntegration.findFirstOrThrow({
      where: { clientId: c.client.id, platform: "POSTIZ" },
    });
    expect(link).toMatchObject({ status: "CONNECTED", externalId: c.groupId });

    await prisma.invoice.updateMany({
      where: { clientId: c.client.id, status: "PENDING" },
      data: { status: "PAID", paidAt: reactivatedAt },
    });
    expect((await reconcileDealLifecycle(deal.id, ctx(reactivatedAt))).to).toBe(
      "ACTIVE",
    );
    expect(await isPostizClientPaused(scope)).toBe(true); // REACTIVATE ainda pendente
    await executor(reactivatedAt);
    expect(await isPostizClientPaused(scope)).toBe(false);

    // Venceu 30 h antes da reativação → revisão; 2 h antes → sai normalmente.
    const ids = await dueIds();
    expect(ids).toContain(c.jobs[1].id);
    expect(ids).not.toContain(c.jobs[0].id);
  });
});
