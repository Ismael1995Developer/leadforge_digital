/**
 * Agendador interno contra o Postgres de teste — a trava (`ScheduledJobRun`)
 * é o que impede rodar duas vezes a mesma ocorrência, então ela é provada no
 * banco de verdade. A rota é um `fetch` falso: nada sai deste processo.
 *
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- agendador/runner.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@backend/lib/prisma";
import type { ScheduledJob } from "./jobs";
import {
  RETRY_AFTER_FAILURE_MS,
  runDueJobs,
  startInternalScheduler,
  type RunnerDeps,
} from "./runner";

const keys: string[] = [];
function job(schedule: ScheduledJob["schedule"] = { every: 5 }): ScheduledJob {
  const key = `teste-agendador-${randomUUID()}`;
  keys.push(key);
  return { key, schedule };
}

afterEach(async () => {
  await prisma.scheduledJobRun.deleteMany({
    where: { job: { in: keys.splice(0) } },
  });
  await prisma.technicalLogEvent.deleteMany({
    where: { scope: "agendador", action: "job-failed" },
  });
});

const T0 = new Date("2026-10-02T13:07:00.000Z"); // ocorrência a cada 5: 13:05
const later = (ms: number) => new Date(T0.getTime() + ms);

function deps(
  over: Partial<RunnerDeps> & { status?: number; delayMs?: number } = {},
): RunnerDeps & { fetchImpl: ReturnType<typeof vi.fn> } {
  const fetchImpl = vi.fn(async () => {
    if (over.delayMs) await new Promise((r) => setTimeout(r, over.delayMs));
    return new Response("{}", { status: over.status ?? 200 });
  });
  return {
    baseUrl: "http://127.0.0.1:3000",
    secret: "segredo-de-teste",
    owner: `inst-${randomUUID()}`,
    now: () => T0,
    ...over,
    fetchImpl,
  } as RunnerDeps & { fetchImpl: ReturnType<typeof vi.fn> };
}

describe("runDueJobs", () => {
  it("roda a ocorrência uma vez e chama a rota com o segredo", async () => {
    const j = job();
    const d = deps();

    expect(await runDueJobs(d, [j])).toEqual([{ job: j.key, outcome: "ok" }]);
    expect(d.fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = d.fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`http://127.0.0.1:3000/api/cron/${j.key}`);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "x-cron-secret": "segredo-de-teste" });

    // Mesma ocorrência: não roda de novo.
    expect(await runDueJobs(d, [j])).toEqual([
      { job: j.key, outcome: "skipped" },
    ]);
    // Próxima ocorrência (13:10): roda.
    const d2 = deps({ now: () => later(4 * 60_000) });
    expect(await runDueJobs(d2, [j])).toEqual([{ job: j.key, outcome: "ok" }]);

    const row = await prisma.scheduledJobRun.findUniqueOrThrow({
      where: { job: j.key },
    });
    expect(row).toMatchObject({
      lastStatus: "OK",
      lastHttpStatus: 200,
      lastScheduledFor: new Date("2026-10-02T13:10:00.000Z"),
      lockedUntil: null,
      lockedBy: null,
    });
  });

  it("duas instâncias na mesma volta: só uma chama a rota", async () => {
    const j = job();
    const a = deps({ delayMs: 50 });
    const b = deps({ delayMs: 50 });

    const [ra, rb] = await Promise.all([
      runDueJobs(a, [j]),
      runDueJobs(b, [j]),
    ]);

    expect(a.fetchImpl.mock.calls.length + b.fetchImpl.mock.calls.length).toBe(
      1,
    );
    expect([ra[0].outcome, rb[0].outcome].sort()).toEqual(["ok", "skipped"]);
  });

  it("falha não cobre a ocorrência: registra, espera 10 min e tenta de novo", async () => {
    const j = job();
    const falha = deps({ status: 500 });

    expect(await runDueJobs(falha, [j])).toEqual([
      { job: j.key, outcome: "failed" },
    ]);
    const row = await prisma.scheduledJobRun.findUniqueOrThrow({
      where: { job: j.key },
    });
    expect(row).toMatchObject({
      lastStatus: "FAILED",
      lastHttpStatus: 500,
      lastError: "HTTP 500",
      lastScheduledFor: null,
      lockedBy: null,
      lockedUntil: later(RETRY_AFTER_FAILURE_MS),
    });
    expect(
      await prisma.technicalLogEvent.count({
        where: { scope: "agendador", action: "job-failed" },
      }),
    ).toBeGreaterThan(0);

    // Dentro do recuo: nem tenta.
    const cedo = deps({ now: () => later(5 * 60_000) });
    expect((await runDueJobs(cedo, [j]))[0].outcome).toBe("skipped");
    expect(cedo.fetchImpl).not.toHaveBeenCalled();

    // Passado o recuo: tenta de novo e cobre a ocorrência da vez.
    const depois = deps({ now: () => later(RETRY_AFTER_FAILURE_MS + 1) });
    expect((await runDueJobs(depois, [j]))[0].outcome).toBe("ok");
  });

  it("rede fora do ar ou timeout: falha sem derrubar as outras rotinas da volta", async () => {
    const quebrada = job();
    const boa = job();
    const d = deps();
    d.fetchImpl.mockRejectedValueOnce(
      Object.assign(new Error("timeout"), { name: "TimeoutError" }),
    );

    expect(await runDueJobs(d, [quebrada, boa])).toEqual([
      { job: quebrada.key, outcome: "failed" },
      { job: boa.key, outcome: "ok" },
    ]);
    const row = await prisma.scheduledJobRun.findUniqueOrThrow({
      where: { job: quebrada.key },
    });
    expect(row.lastError).toBe("timeout");
  });

  it("servidor fora do ar no horário: roda uma vez ao voltar, cobrindo a última ocorrência", async () => {
    const mensal = job({ monthly: { day: 1, at: "06:00" } });
    const d = deps(); // 02/10: a de 01/10 06:00 ainda não foi coberta

    expect((await runDueJobs(d, [mensal]))[0].outcome).toBe("ok");
    expect((await runDueJobs(d, [mensal]))[0].outcome).toBe("skipped");
    const row = await prisma.scheduledJobRun.findUniqueOrThrow({
      where: { job: mensal.key },
    });
    expect(row.lastScheduledFor).toEqual(new Date("2026-10-01T09:00:00.000Z"));
  });
});

describe("startInternalScheduler — só liga quando deve", () => {
  it("desligado por padrão, sem CRON_SECRET e durante o build", () => {
    expect(startInternalScheduler({})).toBe(false);
    expect(startInternalScheduler({ INTERNAL_SCHEDULER: "on" })).toBe(false);
    expect(
      startInternalScheduler({
        INTERNAL_SCHEDULER: "on",
        CRON_SECRET: "x",
        NEXT_PHASE: "phase-production-build",
      }),
    ).toBe(false);
    expect(globalThis.__lfInternalScheduler).toBeUndefined();
  });

  it("liga uma vez por processo", () => {
    vi.useFakeTimers();
    try {
      const env = {
        INTERNAL_SCHEDULER: "on",
        CRON_SECRET: "x",
      };
      expect(startInternalScheduler(env)).toBe(true);
      expect(startInternalScheduler(env)).toBe(false);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
      globalThis.__lfInternalScheduler = undefined;
    }
  });
});
