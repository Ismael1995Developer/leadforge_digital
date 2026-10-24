/**
 * Testes de integração (Postgres real) do retry por canal e dos callbacks
 * published/failed — mesma exceção deliberada de repository.claim.integration.test.ts.
 */

import { describe, it, expect, afterEach } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { NotFoundError, ConflictError } from "@backend/lib/api";
import { retryJob, markJobPublished, markJobFailed } from "./repository";

const createdClientIds: string[] = [];

async function createPostWithJobs(
  jobs: {
    channel: "FACEBOOK" | "INSTAGRAM";
    status?: "AGENDADO" | "PROCESSANDO" | "PUBLICADO" | "FALHA";
    attempts?: number;
  }[],
) {
  const client = await prisma.client.create({
    data: { companyName: `Teste Retry ${Date.now()}-${Math.random()}` },
  });
  createdClientIds.push(client.id);

  const post = await prisma.contentPost.create({
    data: {
      clientId: client.id,
      date: new Date(),
      type: "POST",
      status: "APROVADO",
      channels: jobs.map((j) => j.channel),
    },
  });

  const created = [];
  for (const j of jobs) {
    created.push(
      await prisma.socialPublicationJob.create({
        data: {
          postId: post.id,
          clientId: client.id,
          channel: j.channel,
          status: j.status ?? "AGENDADO",
          scheduledAt: new Date(),
          attempts: j.attempts ?? 0,
        },
      }),
    );
  }
  return { client, post, jobs: created };
}

afterEach(async () => {
  for (const clientId of createdClientIds.splice(0)) {
    await prisma.contentPost.deleteMany({ where: { clientId } });
    await prisma.client.delete({ where: { id: clientId } });
  }
});

describe("retryJob (integração — cenário 6: reprocessar só o canal com falha)", () => {
  it("reprocessa só o job FACEBOOK, sem alterar o job INSTAGRAM do mesmo post", async () => {
    const { jobs } = await createPostWithJobs([
      { channel: "FACEBOOK", status: "FALHA", attempts: 5 },
      { channel: "INSTAGRAM", status: "PUBLICADO" },
    ]);
    const [facebookJob, instagramJob] = jobs;

    const retried = await retryJob(facebookJob.id, "marketing", "user-1");

    expect(retried.status).toBe("AGENDADO");
    expect(retried.attempts).toBe(0);
    expect(retried.requestedById).toBe("user-1");

    const instagramUnchanged =
      await prisma.socialPublicationJob.findUniqueOrThrow({
        where: { id: instagramJob.id },
      });
    expect(instagramUnchanged.status).toBe("PUBLICADO");
    expect(instagramUnchanged.requestedById).toBeNull();
  });

  it("rejeita retry de job que não está em FALHA", async () => {
    const { jobs } = await createPostWithJobs([
      { channel: "FACEBOOK", status: "AGENDADO" },
    ]);
    await expect(
      retryJob(jobs[0].id, "marketing", "user-1"),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("markJobPublished (integração)", () => {
  it("transiciona PROCESSANDO → PUBLICADO e atualiza o ContentPost agregado", async () => {
    const { post, jobs } = await createPostWithJobs([
      { channel: "FACEBOOK", status: "PROCESSANDO" },
    ]);

    const updated = await markJobPublished({
      jobId: jobs[0].id,
      publicationId: jobs[0].postId,
      platform: "FACEBOOK",
      idempotencyKey: jobs[0].idempotencyKey,
      externalId: "meta_post_123",
      publishedAt: new Date(),
    });

    expect(updated.status).toBe("PUBLICADO");
    expect(updated.externalId).toBe("meta_post_123");

    const postAfter = await prisma.contentPost.findUniqueOrThrow({
      where: { id: post.id },
    });
    expect(postAfter.status).toBe("PUBLICADO");
  });

  it("callback duplicado com a mesma idempotencyKey é idempotente (cenário 11 — job já publicado)", async () => {
    const { jobs } = await createPostWithJobs([
      { channel: "FACEBOOK", status: "PROCESSANDO" },
    ]);
    const input = {
      jobId: jobs[0].id,
      publicationId: jobs[0].postId,
      platform: "FACEBOOK" as const,
      idempotencyKey: jobs[0].idempotencyKey,
      externalId: "meta_post_123",
      publishedAt: new Date(),
    };

    const first = await markJobPublished(input);
    const second = await markJobPublished(input);

    expect(first.status).toBe("PUBLICADO");
    expect(second.status).toBe("PUBLICADO");
    expect(second.id).toBe(first.id);
  });

  it("rejeita published pra job que ainda está AGENDADO (nunca foi reivindicado)", async () => {
    const { jobs } = await createPostWithJobs([
      { channel: "FACEBOOK", status: "AGENDADO" },
    ]);
    await expect(
      markJobPublished({
        jobId: jobs[0].id,
        publicationId: jobs[0].postId,
        platform: "FACEBOOK",
        idempotencyKey: jobs[0].idempotencyKey,
        publishedAt: new Date(),
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("rejeita published com idempotencyKey que não confere", async () => {
    const { jobs } = await createPostWithJobs([
      { channel: "FACEBOOK", status: "PROCESSANDO" },
    ]);
    await expect(
      markJobPublished({
        jobId: jobs[0].id,
        publicationId: jobs[0].postId,
        platform: "FACEBOOK",
        idempotencyKey: "chave-errada",
        publishedAt: new Date(),
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("rejeita published com publicationId/platform que não batem com o job (vínculo errado)", async () => {
    const { jobs } = await createPostWithJobs([
      { channel: "FACEBOOK", status: "PROCESSANDO" },
    ]);
    await expect(
      markJobPublished({
        jobId: jobs[0].id,
        publicationId: "outro-post-qualquer",
        platform: "FACEBOOK",
        idempotencyKey: jobs[0].idempotencyKey,
        publishedAt: new Date(),
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("lança NotFoundError pra job inexistente", async () => {
    await expect(
      markJobPublished({
        jobId: "job-inexistente",
        publicationId: "post-inexistente",
        platform: "FACEBOOK",
        idempotencyKey: "x",
        publishedAt: new Date(),
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("markJobFailed (integração)", () => {
  it("reagenda automaticamente (volta pra AGENDADO) quando o erro é retryable e há orçamento", async () => {
    const { jobs } = await createPostWithJobs([
      { channel: "FACEBOOK", status: "PROCESSANDO", attempts: 1 },
    ]);

    const updated = await markJobFailed({
      jobId: jobs[0].id,
      publicationId: jobs[0].postId,
      platform: "FACEBOOK",
      idempotencyKey: jobs[0].idempotencyKey,
      errorCode: "META_TIMEOUT",
      errorMessage: "Timeout ao publicar.",
      retryable: true,
      metaStatusCode: 504,
      failedAt: new Date(),
    });

    expect(updated.status).toBe("AGENDADO");
    expect(updated.scheduledAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("marca FALHA (terminal) quando o erro não é retryable, mesmo que o n8n não avise", async () => {
    const { jobs } = await createPostWithJobs([
      { channel: "FACEBOOK", status: "PROCESSANDO" },
    ]);

    const updated = await markJobFailed({
      jobId: jobs[0].id,
      publicationId: jobs[0].postId,
      platform: "FACEBOOK",
      idempotencyKey: jobs[0].idempotencyKey,
      errorCode: "META_PERMISSION_DENIED",
      errorMessage: "Conta desconectada.",
      retryable: false,
      metaStatusCode: 403,
      failedAt: new Date(),
    });

    expect(updated.status).toBe("FALHA");
  });

  it("a OS reclassifica como não-retryable quando o metaStatusCode é permanente, mesmo se o n8n mandar retryable=true", async () => {
    const { jobs } = await createPostWithJobs([
      { channel: "FACEBOOK", status: "PROCESSANDO" },
    ]);

    const updated = await markJobFailed({
      jobId: jobs[0].id,
      publicationId: jobs[0].postId,
      platform: "FACEBOOK",
      idempotencyKey: jobs[0].idempotencyKey,
      errorCode: "META_BAD_REQUEST",
      errorMessage: "Mídia inválida.",
      retryable: true, // n8n manda true, mas 400 é permanente pela política da OS
      metaStatusCode: 400,
      failedAt: new Date(),
    });

    expect(updated.status).toBe("FALHA");
    expect(updated.lastRetryable).toBe(false);
  });
});
