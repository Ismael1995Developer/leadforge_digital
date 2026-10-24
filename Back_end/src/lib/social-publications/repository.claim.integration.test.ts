/**
 * Testes de INTEGRAÇÃO contra o Postgres real de desenvolvimento — exceção
 * deliberada à convenção do projeto de só testar função pura (ver
 * retry-policy.test.ts etc.). O claim atômico só pode ser provado com
 * concorrência de banco de verdade; não dá pra simular com mock.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.claim.integration
 */

import { describe, it, expect, afterEach } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { claimDueJobs, claimOneJob } from "./repository";

const createdClientIds: string[] = [];

async function createDueJob(overrides?: {
  scheduledAt?: Date;
  attempts?: number;
  maxAttempts?: number;
}) {
  const client = await prisma.client.create({
    data: {
      companyName: `Teste Social Publishing ${Date.now()}-${Math.random()}`,
    },
  });
  createdClientIds.push(client.id);

  const post = await prisma.contentPost.create({
    data: {
      clientId: client.id,
      date: new Date(),
      type: "POST",
      status: "APROVADO",
      channels: ["FACEBOOK"],
    },
  });

  const job = await prisma.socialPublicationJob.create({
    data: {
      postId: post.id,
      clientId: client.id,
      channel: "FACEBOOK",
      scheduledAt: overrides?.scheduledAt ?? new Date(Date.now() - 60_000),
      attempts: overrides?.attempts ?? 0,
      maxAttempts: overrides?.maxAttempts ?? 5,
    },
  });

  return { client, post, job };
}

afterEach(async () => {
  // ContentPost -> SocialPublicationJob(+Event) em cascade; Client não tem
  // cascade de ContentPost, então a ordem importa.
  for (const clientId of createdClientIds.splice(0)) {
    await prisma.contentPost.deleteMany({ where: { clientId } });
    await prisma.client.delete({ where: { id: clientId } });
  }
});

describe("claimDueJobs (integração — Postgres real)", () => {
  it("reivindica job AGENDADO com scheduledAt vencido (cenário 1 — publicação automática no horário agendado)", async () => {
    const { job } = await createDueJob();

    const claimed = await claimDueJobs({ limit: 10, workerId: "n8n-cron" });

    const match = claimed.find((j) => j.id === job.id);
    expect(match).toBeDefined();
    expect(match?.status).toBe("PROCESSANDO");
    expect(match?.claimedBy).toBe("n8n-cron");
    expect(match?.attempts).toBe(1);
  });

  it("não reivindica job agendado para o futuro", async () => {
    const { job } = await createDueJob({
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    const claimed = await claimDueJobs({ limit: 10, workerId: "n8n-cron" });

    expect(claimed.find((j) => j.id === job.id)).toBeUndefined();
  });

  it("não reivindica job que já esgotou maxAttempts", async () => {
    const { job } = await createDueJob({ attempts: 5, maxAttempts: 5 });

    const claimed = await claimDueJobs({ limit: 10, workerId: "n8n-cron" });

    expect(claimed.find((j) => j.id === job.id)).toBeUndefined();
  });
});

describe("claimOneJob (integração — Postgres real)", () => {
  it("reivindica o job específico pedido (cenário 2 — publicação manual pelo webhook)", async () => {
    const { job } = await createDueJob();

    const claimed = await claimOneJob({
      jobId: job.id,
      workerId: "n8n-webhook",
    });

    expect(claimed).not.toBeNull();
    expect(claimed?.status).toBe("PROCESSANDO");
    expect(claimed?.claimedBy).toBe("n8n-webhook");
  });

  it("devolve null pra job inexistente", async () => {
    const claimed = await claimOneJob({
      jobId: "job-inexistente",
      workerId: "n8n-webhook",
    });
    expect(claimed).toBeNull();
  });

  it("duas chamadas concorrentes no MESMO job — só uma ganha (cenário 3 — duplo clique em Publicar agora)", async () => {
    const { job } = await createDueJob();

    const [a, b] = await Promise.all([
      claimOneJob({ jobId: job.id, workerId: "clique-1" }),
      claimOneJob({ jobId: job.id, workerId: "clique-2" }),
    ]);

    const winners = [a, b].filter((r) => r !== null);
    expect(winners).toHaveLength(1);

    const final = await prisma.socialPublicationJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(final.status).toBe("PROCESSANDO");
    expect(final.attempts).toBe(1); // não incrementou duas vezes
  });

  it("já reivindicado por claim-due, uma nova claimOneJob no mesmo job devolve null", async () => {
    const { job } = await createDueJob();
    await claimDueJobs({ limit: 10, workerId: "n8n-cron" });

    const second = await claimOneJob({
      jobId: job.id,
      workerId: "n8n-webhook",
    });
    expect(second).toBeNull();
  });
});

describe("claim-due × claim-one concorrentes no mesmo job (cenário 4 — webhook e agendador simultâneos)", () => {
  it("só um dos dois caminhos reivindica o job", async () => {
    const { job } = await createDueJob();

    const [dueResult, oneResult] = await Promise.all([
      claimDueJobs({ limit: 10, workerId: "n8n-cron" }),
      claimOneJob({ jobId: job.id, workerId: "n8n-webhook" }),
    ]);

    const dueWon = dueResult.some((j) => j.id === job.id);
    const oneWon = oneResult?.id === job.id;

    // Exatamente um dos dois caminhos reivindicou — nunca os dois, nunca nenhum.
    expect(Number(dueWon) + Number(oneWon)).toBe(1);

    const final = await prisma.socialPublicationJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(final.status).toBe("PROCESSANDO");
    expect(final.attempts).toBe(1);
  });
});
