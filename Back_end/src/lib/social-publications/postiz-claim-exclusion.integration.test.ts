/**
 * Teste de INTEGRAÇÃO (Postgres real) da exclusão SQL que impede o n8n de
 * reivindicar jobs de cliente com opt-in POSTIZ. É a garantia de "nunca os
 * dois executores publicando o mesmo job" (fase 7) e só pode ser provada
 * contra o banco: a condição vive dentro do `$queryRaw` de
 * `claimDueJobs`/`claimOneJob`, não em código TypeScript mockável.
 *
 * O outro lado da garantia — cliente LEGACY continua sendo reivindicado
 * normalmente — é testado aqui junto, porque é exatamente a regressão que
 * uma exclusão mal escrita causaria (nenhum job sairia mais pelo n8n).
 *
 * Como rodar localmente (exige TEST_DATABASE_URL — ver test/guard-database.ts,
 * nunca cai pra DATABASE_URL/.env):
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   TEST_DATABASE_URL=postgresql://.../leadforge_test npx prisma migrate deploy
 *   TEST_DATABASE_URL=postgresql://.../leadforge_test npm run test -- postiz-claim-exclusion
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

// Mesmo stub dos demais *.integration.test.ts do projeto: a cadeia de import
// do scheduler passa por @backend/lib/tenant/context -> @/auth (next-auth), que não
// carrega fora do runtime do Next. Nada aqui usa sessão — as duas filas são
// resolvidas por SQL puro.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { claimDueJobs, claimOneJob } from "./repository";
import { listDuePostizJobs } from "./postiz-scheduler";

const createdClientIds: string[] = [];

interface JobOverrides {
  channel?: "FACEBOOK" | "INSTAGRAM";
  scheduledAt?: Date;
  externalId?: string;
  lastErrorCode?: string;
}

/** Cliente + post aprovado + job vencido, opcionalmente com vínculo POSTIZ. */
async function createScenario(
  postiz?: {
    status: "CONNECTED" | "DISABLED";
    publishingProvider: "POSTIZ" | "LEGACY";
    deleted?: boolean;
  },
  jobOverrides: JobOverrides = {},
) {
  const client = await prisma.client.create({
    data: { companyName: `Teste Postiz Claim ${randomUUID()}` },
  });
  createdClientIds.push(client.id);

  if (postiz) {
    await prisma.clientIntegration.create({
      data: {
        clientId: client.id,
        platform: "POSTIZ",
        externalId: `group-${randomUUID()}`,
        externalName: "Grupo de teste",
        status: postiz.status,
        config: {
          publishingProvider: postiz.publishingProvider,
        } as Prisma.InputJsonObject,
        deletedAt: postiz.deleted ? new Date() : null,
      },
    });
  }

  const post = await prisma.contentPost.create({
    data: {
      clientId: client.id,
      date: new Date(),
      type: "POST",
      status: "APROVADO",
      channels: ["FACEBOOK"],
      description: "Texto aprovado para publicar",
    },
  });

  const job = await prisma.socialPublicationJob.create({
    data: {
      postId: post.id,
      clientId: client.id,
      channel: jobOverrides.channel ?? "FACEBOOK",
      scheduledAt: jobOverrides.scheduledAt ?? new Date(Date.now() - 60_000),
      externalId: jobOverrides.externalId ?? null,
      lastErrorCode: jobOverrides.lastErrorCode ?? null,
    },
  });

  return { client, job };
}

const POSTIZ_ON = {
  status: "CONNECTED" as const,
  publishingProvider: "POSTIZ" as const,
};

afterEach(async () => {
  for (const clientId of createdClientIds.splice(0)) {
    await prisma.contentPost.deleteMany({ where: { clientId } });
    // ClientIntegration cai por cascade do Client.
    await prisma.client.delete({ where: { id: clientId } });
  }
});

describe("fila do n8n × opt-in POSTIZ (integração — Postgres real)", () => {
  it("claimDueJobs NÃO reivindica job de cliente com opt-in POSTIZ ativo", async () => {
    const { job } = await createScenario({
      status: "CONNECTED",
      publishingProvider: "POSTIZ",
    });

    const claimed = await claimDueJobs({ limit: 50, workerId: "n8n-cron" });

    expect(claimed.find((j) => j.id === job.id)).toBeUndefined();
    const final = await prisma.socialPublicationJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(final.status).toBe("AGENDADO");
    expect(final.attempts).toBe(0);
  });

  it("claimOneJob NÃO reivindica job de cliente com opt-in POSTIZ ativo", async () => {
    const { job } = await createScenario({
      status: "CONNECTED",
      publishingProvider: "POSTIZ",
    });

    await expect(
      claimOneJob({ jobId: job.id, workerId: "n8n-webhook" }),
    ).resolves.toBeNull();
  });

  it("LEGACY intacto: job de cliente sem vínculo POSTIZ continua sendo reivindicado", async () => {
    const { job } = await createScenario();

    const claimed = await claimDueJobs({ limit: 50, workerId: "n8n-cron" });

    const match = claimed.find((j) => j.id === job.id);
    expect(match).toBeDefined();
    expect(match?.status).toBe("PROCESSANDO");
  });

  it.each([
    [
      "vínculo existe mas a flag é LEGACY",
      { status: "CONNECTED" as const, publishingProvider: "LEGACY" as const },
    ],
    [
      "vínculo POSTIZ desativado (DISABLED)",
      { status: "DISABLED" as const, publishingProvider: "POSTIZ" as const },
    ],
    [
      "vínculo POSTIZ com soft delete",
      {
        status: "CONNECTED" as const,
        publishingProvider: "POSTIZ" as const,
        deleted: true,
      },
    ],
  ])("LEGACY intacto quando %s", async (_label, postiz) => {
    const { job } = await createScenario(postiz);

    const claimed = await claimDueJobs({ limit: 50, workerId: "n8n-cron" });

    expect(claimed.find((j) => j.id === job.id)).toBeDefined();
  });
});

describe("fila do executor POSTIZ (integração — Postgres real)", () => {
  async function dueIds() {
    return (await listDuePostizJobs(200)).map((row) => row.id);
  }

  it("seleciona job POSTIZ vencido", async () => {
    const { job } = await createScenario(POSTIZ_ON);

    expect(await dueIds()).toContain(job.id);
  });

  it("NÃO seleciona job de cliente LEGACY", async () => {
    const { job } = await createScenario();

    expect(await dueIds()).not.toContain(job.id);
  });

  it("as duas filas são disjuntas — nenhum job aparece nas duas", async () => {
    const postiz = await createScenario(POSTIZ_ON);
    const legacy = await createScenario();

    const postizQueue = await dueIds();
    const n8nQueue = (
      await claimDueJobs({ limit: 200, workerId: "n8n-cron" })
    ).map((j) => j.id);

    expect(postizQueue).toContain(postiz.job.id);
    expect(n8nQueue).toContain(legacy.job.id);
    // A interseção precisa ser vazia: é isso que garante "nunca os dois
    // executores no mesmo job".
    expect(postizQueue.filter((id) => n8nQueue.includes(id))).toEqual([]);
  });

  it.each([
    [
      "já tem externalId (idempotência)",
      { externalId: "postiz-post-ja-publicado" },
    ],
    [
      "resultado incerto trava o reenvio",
      { lastErrorCode: "POSTIZ_OUTCOME_UNKNOWN" },
    ],
    ["ainda não venceu", { scheduledAt: new Date(Date.now() + 3_600_000) }],
    [
      "canal ainda não suportado (Instagram)",
      { channel: "INSTAGRAM" as const },
    ],
  ])("NÃO seleciona job POSTIZ que %s", async (_label, overrides) => {
    const { job } = await createScenario(POSTIZ_ON, overrides);

    expect(await dueIds()).not.toContain(job.id);
  });
});
