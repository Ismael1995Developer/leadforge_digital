/**
 * Retenção (`/api/cron/retencao`) contra Postgres real (TEST_DATABASE_URL).
 *
 * Contenção do achado C1 da auditoria de 2026-10-06: a rotina apagava DE VEZ
 * as tarefas concluídas há mais de 30 dias e, pelo `onDelete: Cascade`, as
 * horas apontadas nelas (`TaskTimeEntry`), que o fechamento de horas e os
 * relatórios leem. Uma tarefa com taxa faturável (`BillableRate`,
 * `onDelete: Restrict`) fazia o apagamento falhar DEPOIS de o relatório já
 * estar gravado e o e-mail enviado — e isso se repetia todo dia.
 *
 * O módulo usa o tenant fixo `leadforge`. Para não tocar em fixture de outra
 * suíte no banco compartilhado, as tarefas daqui têm `updatedAt` no ano 2000
 * e a rotina roda com `now` em março de 2000: só elas ficam elegíveis.
 *
 * Como rodar: npm run test -- retencao/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

const email = vi.hoisted(() => ({ sendEmail: vi.fn() }));

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email", () => ({
  getEmailConfig: () => ({ from: { address: "arquivo@exemplo.test" } }),
  sendEmail: email.sendEmail,
}));
vi.mock("@backend/lib/email/sender", () => ({ sendEmail: email.sendEmail }));

import { prisma } from "@backend/lib/prisma";
import { RETENTION_DAYS, runRetention } from "./repository";

const TENANT = "leadforge";
const SPACE = "marketing";
const OLD = new Date("2000-01-01T12:00:00Z");
const NOW = new Date("2000-03-01T12:00:00Z");
const CUTOFF = new Date(NOW.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
const LIGADA = { RETENTION_HARD_DELETE: "on" };

let run = "";
const tasks: string[] = [];

/** Tarefa concluída no espaço marketing (status `DONE`). */
async function doneTask(label: string): Promise<{ id: string; title: string }> {
  const title = `retencao-${run}-${label}`;
  const t = await prisma.task.create({
    data: { tenantId: TENANT, space: SPACE, title, status: "DONE" },
    select: { id: true },
  });
  tasks.push(t.id);
  return { id: t.id, title };
}

/** Uma hora apontada (o que o fechamento de horas lê). */
async function hours(taskId: string) {
  await prisma.taskTimeEntry.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      taskId,
      executor: "HUMAN",
      seconds: 3600,
      startedAt: OLD,
      endedAt: new Date(OLD.getTime() + 3600 * 1000),
    },
  });
}

/** Taxa faturável da tarefa — `onDelete: Restrict` no banco. */
async function rate(taskId: string) {
  await prisma.billableRate.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      scope: "TASK",
      taskId,
      billableCentsPerHour: 15_000,
      effectiveFrom: OLD,
    },
  });
}

/**
 * Concluída "há muito tempo". SQL cru de propósito: o Prisma regrava
 * `updatedAt` em todo update. Chamar depois de criar horas/taxa.
 */
async function backdate(...ids: string[]) {
  for (const id of ids) {
    await prisma.$executeRaw`UPDATE "Task" SET "updatedAt" = ${OLD} WHERE id = ${id}`;
  }
}

async function exists(id: string): Promise<boolean> {
  return (await prisma.task.count({ where: { id } })) === 1;
}

/** Relatórios gravados por ESTA suíte (o corte é exclusivo do ano 2000). */
function reports() {
  return prisma.archivedReport.findMany({
    where: { tenantId: TENANT, cutoff: CUTOFF },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Troca o cliente da transação da retenção por um embrulho — para simular
 * falha ou mudança concorrente NO MEIO da transação real.
 */
function interceptTransaction(
  wrap: (tx: Prisma.TransactionClient) => Prisma.TransactionClient,
) {
  type Fn = (tx: Prisma.TransactionClient) => Promise<unknown>;
  const original = prisma.$transaction.bind(prisma) as unknown as (
    fn: Fn,
    opts?: unknown,
  ) => Promise<unknown>;
  return vi
    .spyOn(prisma, "$transaction")
    .mockImplementation(((fn: Fn, opts?: unknown) =>
      original((tx) => fn(wrap(tx)), opts)) as never);
}

beforeEach(() => {
  run = randomUUID().slice(0, 8);
  email.sendEmail.mockReset();
  email.sendEmail.mockResolvedValue({ success: true });
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await prisma.archivedReport.deleteMany({
    where: { tenantId: TENANT, cutoff: CUTOFF },
  });
  await prisma.billableRate.deleteMany({ where: { taskId: { in: tasks } } });
  // As horas saem junto (Cascade) — aqui é o banco de teste.
  await prisma.task.deleteMany({ where: { id: { in: tasks } } });
  tasks.length = 0;
});

describe("premissas do banco (por que a retenção precisa de trava)", () => {
  it("apagar a tarefa apaga junto as horas (Cascade); com taxa faturável o banco recusa (Restrict)", async () => {
    const comHoras = await doneTask("cascade");
    await hours(comHoras.id);
    await prisma.task.delete({ where: { id: comHoras.id } });
    expect(
      await prisma.taskTimeEntry.count({ where: { taskId: comHoras.id } }),
    ).toBe(0);

    const comTaxa = await doneTask("restrict");
    await rate(comTaxa.id);
    await expect(
      prisma.task.delete({ where: { id: comTaxa.id } }),
    ).rejects.toMatchObject({ code: "P2003" });
  });
});

describe("retenção desligada (padrão)", () => {
  it("não apaga tarefa nem horas, não grava relatório nem envia e-mail", async () => {
    const comHoras = await doneTask("com-horas");
    await hours(comHoras.id);
    const semHoras = await doneTask("sem-horas");
    await backdate(comHoras.id, semHoras.id);

    // Sem a variável no ambiente (o caminho da rota de cron)…
    vi.stubEnv("RETENTION_HARD_DELETE", "");
    expect(await runRetention({ now: NOW })).toEqual({
      enabled: false,
      results: [],
      totalArchived: 0,
    });
    // …e qualquer valor que não seja exatamente "on".
    for (const valor of ["true", "1", "ON", " on"]) {
      const r = await runRetention({
        now: NOW,
        env: { RETENTION_HARD_DELETE: valor },
      });
      expect(r.enabled).toBe(false);
    }

    expect(await exists(comHoras.id)).toBe(true);
    expect(await exists(semHoras.id)).toBe(true);
    expect(
      await prisma.taskTimeEntry.count({ where: { taskId: comHoras.id } }),
    ).toBe(1);
    expect(await reports()).toHaveLength(0);
    expect(email.sendEmail).not.toHaveBeenCalled();
  });
});

describe("retenção ligada (RETENTION_HARD_DELETE=on)", () => {
  it("tarefa com horas apontadas não é apagada — nem as horas", async () => {
    const comHoras = await doneTask("com-horas");
    await hours(comHoras.id);
    const semHoras = await doneTask("sem-horas");
    await backdate(comHoras.id, semHoras.id);

    const r = await runRetention({ now: NOW, env: LIGADA });

    expect(r.enabled).toBe(true);
    expect(await exists(comHoras.id)).toBe(true);
    expect(
      await prisma.taskTimeEntry.count({ where: { taskId: comHoras.id } }),
    ).toBe(1);
    expect(await exists(semHoras.id)).toBe(false);
  });

  it("taxa faturável (BillableRate) não deixa a rotina em estado parcial nem repete relatório", async () => {
    const comTaxa = await doneTask("com-taxa");
    await rate(comTaxa.id);
    const livre = await doneTask("livre");
    await backdate(comTaxa.id, livre.id);

    // Duas execuções: antes, a 1ª gravava relatório + e-mail e falhava no
    // Restrict; a 2ª (dia seguinte) repetia tudo.
    await runRetention({ now: NOW, env: LIGADA });
    await runRetention({ now: NOW, env: LIGADA });

    expect(await exists(comTaxa.id)).toBe(true);
    expect(
      await prisma.billableRate.count({ where: { taskId: comTaxa.id } }),
    ).toBe(1);
    expect(await exists(livre.id)).toBe(false);
    const rs = await reports();
    expect(rs).toHaveLength(1);
    expect(rs[0].itemCount).toBe(1);
    expect(email.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("relatório, e-mail e apagamento descrevem exatamente as mesmas tarefas", async () => {
    const a = await doneTask("a");
    const b = await doneTask("b");
    const protegida = await doneTask("protegida");
    await hours(protegida.id);
    await backdate(a.id, b.id, protegida.id);

    const r = await runRetention({ now: NOW, env: LIGADA });

    const marketing = r.results.find((x) => x.space === SPACE);
    const rs = await reports();
    expect(rs).toHaveLength(1);
    expect(marketing).toEqual({
      space: SPACE,
      archived: 2,
      reportId: rs[0].id,
    });
    expect(rs[0].itemCount).toBe(2);
    expect(await exists(a.id)).toBe(false);
    expect(await exists(b.id)).toBe(false);
    expect(await exists(protegida.id)).toBe(true);
    expect(rs[0].html).toContain(a.title);
    expect(rs[0].html).toContain(b.title);
    expect(rs[0].html).not.toContain(protegida.title);

    expect(email.sendEmail).toHaveBeenCalledTimes(1);
    expect(email.sendEmail.mock.calls[0][0]).toMatchObject({
      html: rs[0].html,
    });
  });

  it("falha ao gravar o relatório desfaz o apagamento e não envia e-mail", async () => {
    const a = await doneTask("a");
    await backdate(a.id);
    interceptTransaction(
      (tx) =>
        new Proxy(tx, {
          get(target, prop) {
            if (prop === "archivedReport") {
              return {
                create: async () => {
                  throw new Error("falha simulada ao gravar o relatório");
                },
              };
            }
            return Reflect.get(target, prop);
          },
        }),
    );

    await expect(runRetention({ now: NOW, env: LIGADA })).rejects.toThrow(
      "falha simulada",
    );

    expect(await exists(a.id)).toBe(true);
    expect(await reports()).toHaveLength(0);
    expect(email.sendEmail).not.toHaveBeenCalled();
  });

  it("tarefa que deixa de ser elegível no meio da execução desfaz tudo", async () => {
    const a = await doneTask("a");
    const protegida = await doneTask("protegida");
    await hours(protegida.id);
    await backdate(a.id, protegida.id);
    // Simula a leitura "vendo" a protegida como elegível (ex.: a hora foi
    // apontada entre a leitura e o apagamento).
    const extra = await prisma.task.findUniqueOrThrow({
      where: { id: protegida.id },
      select: {
        id: true,
        title: true,
        updatedAt: true,
        client: { select: { companyName: true } },
      },
    });
    interceptTransaction(
      (tx) =>
        new Proxy(tx, {
          get(target, prop) {
            const delegate = Reflect.get(target, prop);
            if (prop !== "task") return delegate;
            return new Proxy(delegate as object, {
              get(t, p) {
                const fn = Reflect.get(t, p);
                if (p !== "findMany") return fn;
                return async (args: unknown) => [
                  ...(await (fn as (a: unknown) => Promise<unknown[]>).call(
                    t,
                    args,
                  )),
                  extra,
                ];
              },
            });
          },
        }),
    );

    await expect(runRetention({ now: NOW, env: LIGADA })).rejects.toThrow(
      "algo mudou durante a execução",
    );

    expect(await exists(a.id)).toBe(true);
    expect(await exists(protegida.id)).toBe(true);
    expect(
      await prisma.taskTimeEntry.count({ where: { taskId: protegida.id } }),
    ).toBe(1);
    expect(await reports()).toHaveLength(0);
    expect(email.sendEmail).not.toHaveBeenCalled();
  });
});
