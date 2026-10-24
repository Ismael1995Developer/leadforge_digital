/**
 * Passo de fluxo cujo envio falhou não se perde — Postgres real
 * (TEST_DATABASE_URL).
 *
 * O motor marca o passo como enviado ANTES de o envio acontecer (o cron e o
 * webhook falam com o gateway depois). Antes, quando o envio falhava (conta
 * desconectada, gateway fora), a instância já tinha avançado e aquele passo
 * nunca saía. `rescheduleFailedFlowStep` devolve o passo para o próximo ciclo.
 *
 * Como rodar: npm run test -- repository.retry
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import {
  advanceDueInstances,
  cancelFlowInstanceOnPausedSend,
  rescheduleFailedFlowStep,
  startInstanceIfNeeded,
} from "./repository";

// Espaço próprio por execução: nenhum outro fluxo ativo interfere.
const SPACE = `teste-fluxo-${randomUUID().slice(0, 8)}`;
const flowIds: string[] = [];

function chat(): string {
  return `5511${Math.floor(Math.random() * 1e8)
    .toString()
    .padStart(8, "0")}@s.whatsapp.net`;
}

async function createFlow(texts: string[]) {
  const flow = await prisma.waFlow.create({
    data: {
      tenantId: "leadforge",
      space: SPACE,
      name: `Fluxo ${SPACE}`,
      active: true,
      steps: {
        create: texts.map((text, order) => ({ order, text, waitMinutes: 0 })),
      },
    },
  });
  flowIds.push(flow.id);
  return flow;
}

/** Torna a instância vencida já, sem esperar o tempo de verdade. */
async function makeDue(instanceId: string) {
  await prisma.waFlowInstance.update({
    where: { id: instanceId },
    data: { nextSendAt: new Date(Date.now() - 1000) },
  });
}

async function jobsFor(instanceId: string) {
  const jobs = await advanceDueInstances();
  return jobs.filter((j) => j.instanceId === instanceId);
}

afterEach(async () => {
  if (flowIds.length) {
    // cascade apaga steps + instâncias
    await prisma.waFlow.deleteMany({
      where: { id: { in: flowIds.splice(0) } },
    });
  }
});

describe("passo do cron que falhou", () => {
  it("volta para a instância e é reenviado no próximo ciclo", async () => {
    await createFlow(["bem-vindo", "segundo passo", "terceiro passo"]);
    const first = await startInstanceIfNeeded(SPACE, chat());
    await makeDue(first!.instanceId);

    const [job] = await jobsFor(first!.instanceId);
    expect(job).toMatchObject({ stepIndex: 1, text: "segundo passo" });

    const before = Date.now();
    await rescheduleFailedFlowStep(job!);

    const row = await prisma.waFlowInstance.findUniqueOrThrow({
      where: { id: job!.instanceId },
    });
    expect(row.stepIndex).toBe(0);
    expect(row.status).toBe("running");
    // Nova tentativa agendada (15 min), não imediata.
    expect(row.nextSendAt!.getTime()).toBeGreaterThan(before + 10 * 60_000);

    await makeDue(job!.instanceId);
    const [retry] = await jobsFor(job!.instanceId);
    expect(retry).toMatchObject({ stepIndex: 1, text: "segundo passo" });
  });

  it("o último passo que falhou reabre a instância concluída", async () => {
    await createFlow(["bem-vindo", "último"]);
    const first = await startInstanceIfNeeded(SPACE, chat());
    await makeDue(first!.instanceId);
    const [job] = await jobsFor(first!.instanceId);
    expect(job).toMatchObject({ stepIndex: 1, text: "último" });
    expect(
      (
        await prisma.waFlowInstance.findUniqueOrThrow({
          where: { id: job!.instanceId },
        })
      ).status,
    ).toBe("completed");

    await rescheduleFailedFlowStep(job!);
    await makeDue(job!.instanceId);

    const [retry] = await jobsFor(job!.instanceId);
    expect(retry).toMatchObject({ stepIndex: 1, text: "último" });
  });

  it("devolver duas vezes o mesmo passo não recua além dele", async () => {
    await createFlow(["bem-vindo", "segundo passo", "terceiro passo"]);
    const first = await startInstanceIfNeeded(SPACE, chat());
    await makeDue(first!.instanceId);
    const [job] = await jobsFor(first!.instanceId);

    await rescheduleFailedFlowStep(job!);
    await rescheduleFailedFlowStep(job!);

    const row = await prisma.waFlowInstance.findUniqueOrThrow({
      where: { id: job!.instanceId },
    });
    expect(row.stepIndex).toBe(0);
  });
});

describe("1º passo (webhook) que falhou", () => {
  it("o cron envia o passo 0 na retomada", async () => {
    await createFlow(["bem-vindo", "segundo passo"]);
    const first = await startInstanceIfNeeded(SPACE, chat());
    expect(first).toMatchObject({ stepIndex: 0, text: "bem-vindo" });

    await rescheduleFailedFlowStep(first!);
    const row = await prisma.waFlowInstance.findUniqueOrThrow({
      where: { id: first!.instanceId },
    });
    expect(row.stepIndex).toBe(-1);
    expect(row.status).toBe("running");

    await makeDue(first!.instanceId);
    const [retry] = await jobsFor(first!.instanceId);
    expect(retry).toMatchObject({ stepIndex: 0, text: "bem-vindo" });
  });

  it("fluxo de passo único também é retomado", async () => {
    await createFlow(["único"]);
    const first = await startInstanceIfNeeded(SPACE, chat());
    await rescheduleFailedFlowStep(first!);
    await makeDue(first!.instanceId);

    const [retry] = await jobsFor(first!.instanceId);
    expect(retry).toMatchObject({ stepIndex: 0, text: "único" });
    const row = await prisma.waFlowInstance.findUniqueOrThrow({
      where: { id: first!.instanceId },
    });
    expect(row.status).toBe("completed");
  });
});

describe("cron sobreposto", () => {
  it("duas execuções simultâneas enviam o passo uma vez só", async () => {
    await createFlow(["bem-vindo", "segundo passo", "terceiro passo"]);
    const first = await startInstanceIfNeeded(SPACE, chat());
    await makeDue(first!.instanceId);

    // Várias execuções em paralelo: todas leem a instância vencida antes de
    // qualquer uma gravar o avanço — só a reivindicação condicional impede
    // o envio repetido.
    const runs = await Promise.all(
      Array.from({ length: 4 }, () => advanceDueInstances()),
    );
    const mine = runs.flat().filter((j) => j.instanceId === first!.instanceId);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ stepIndex: 1 });
  });
});

describe("envio recusado por conta pausada", () => {
  it("encerra a instância: o cron não reenvia e a conversa não recomeça o fluxo", async () => {
    await createFlow(["boas-vindas", "segundo passo"]);
    const jid = chat();
    const first = await startInstanceIfNeeded(SPACE, jid);
    expect(first).not.toBeNull();

    await cancelFlowInstanceOnPausedSend(first!);

    const instance = await prisma.waFlowInstance.findUniqueOrThrow({
      where: { id: first!.instanceId },
    });
    expect(instance).toMatchObject({ status: "cancelled", nextSendAt: null });

    // Mesmo vencida, a instância encerrada nunca volta ao cron…
    await prisma.waFlowInstance.update({
      where: { id: first!.instanceId },
      data: { nextSendAt: new Date(Date.now() - 1000) },
    });
    expect(await jobsFor(first!.instanceId)).toEqual([]);
    // …e uma nova mensagem da mesma conversa não reinicia o fluxo.
    expect(await startInstanceIfNeeded(SPACE, jid)).toBeNull();
  });

  it("não age se a instância já saiu deste passo", async () => {
    await createFlow(["boas-vindas", "segundo passo"]);
    const first = await startInstanceIfNeeded(SPACE, chat());
    await cancelFlowInstanceOnPausedSend({ ...first!, stepIndex: 7 });
    const instance = await prisma.waFlowInstance.findUniqueOrThrow({
      where: { id: first!.instanceId },
    });
    expect(instance.status).toBe("running");
  });
});
