import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/tarefas/activity-monitor", () => ({
  runActivityMonitorSweep: vi.fn(),
}));
vi.mock("@backend/lib/jornada/weeklyTargetMonitor", () => ({
  runWeeklyTargetMonitorSweep: vi.fn(),
}));
vi.mock("@backend/lib/tarefas/repository", () => ({
  runTimerAutoPauseSweep: vi.fn(),
}));
vi.mock("@backend/lib/tarefas/overdue-reminder", () => ({
  runOverdueTaskReminderSweep: vi.fn(),
}));

import { runActivityMonitorSweep } from "@backend/lib/tarefas/activity-monitor";
import { runWeeklyTargetMonitorSweep } from "@backend/lib/jornada/weeklyTargetMonitor";
import { runTimerAutoPauseSweep } from "@backend/lib/tarefas/repository";
import { runOverdueTaskReminderSweep } from "@backend/lib/tarefas/overdue-reminder";
import { POST } from "./route";

const CRON_SECRET = "segredo-de-teste-nao-real";

const sweepMock = runActivityMonitorSweep as unknown as ReturnType<
  typeof vi.fn
>;
const weeklyTargetSweepMock =
  runWeeklyTargetMonitorSweep as unknown as ReturnType<typeof vi.fn>;
const timerAutoPauseSweepMock = runTimerAutoPauseSweep as unknown as ReturnType<
  typeof vi.fn
>;
const overdueReminderSweepMock =
  runOverdueTaskReminderSweep as unknown as ReturnType<typeof vi.fn>;

function req(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost/api/cron/tarefas-atividade", {
    method: "POST",
    headers,
  });
}

beforeEach(() => {
  sweepMock.mockReset();
  weeklyTargetSweepMock.mockReset();
  weeklyTargetSweepMock.mockResolvedValue({
    checked: 0,
    notificationsSent: 0,
    errors: [],
  });
  timerAutoPauseSweepMock.mockReset();
  timerAutoPauseSweepMock.mockResolvedValue({
    checked: 0,
    paused: 0,
    closedAtShiftEnd: 0,
    skipped: 0,
    errors: [],
  });
  overdueReminderSweepMock.mockReset();
  overdueReminderSweepMock.mockResolvedValue({
    checked: 0,
    notified: 0,
    alreadyNotifiedToday: 0,
    skippedNoAssignee: 0,
    errors: [],
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/cron/tarefas-atividade — proteção e resumo (Fase 10)", () => {
  it("sem CRON_SECRET configurado → 503, nunca roda a varredura", async () => {
    vi.stubEnv("CRON_SECRET", "");

    const response = await POST(req({ "x-cron-secret": "qualquer-coisa" }));
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.error).toMatch(/CRON_SECRET/);
    expect(sweepMock).not.toHaveBeenCalled();
    expect(weeklyTargetSweepMock).not.toHaveBeenCalled();
    expect(timerAutoPauseSweepMock).not.toHaveBeenCalled();
    expect(overdueReminderSweepMock).not.toHaveBeenCalled();
  });

  it("header ausente → 401, nunca roda a varredura", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);

    const response = await POST(req());
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error).toBe("Não autorizado.");
    expect(sweepMock).not.toHaveBeenCalled();
    expect(weeklyTargetSweepMock).not.toHaveBeenCalled();
    expect(timerAutoPauseSweepMock).not.toHaveBeenCalled();
    expect(overdueReminderSweepMock).not.toHaveBeenCalled();
  });

  it("header errado → 401, nunca roda a varredura", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);

    const response = await POST(req({ "x-cron-secret": "errado" }));

    expect(response.status).toBe(401);
    expect(sweepMock).not.toHaveBeenCalled();
    expect(weeklyTargetSweepMock).not.toHaveBeenCalled();
    expect(timerAutoPauseSweepMock).not.toHaveBeenCalled();
    expect(overdueReminderSweepMock).not.toHaveBeenCalled();
  });

  it("header correto → roda as QUATRO varreduras (atividade + meta semanal + auto-pausa do cronômetro + lembrete de tarefas atrasadas) e devolve o resumo de cada uma", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    sweepMock.mockResolvedValue({
      checked: 5,
      active: 3,
      idle: 1,
      reminded: 1,
      errors: [],
    });
    weeklyTargetSweepMock.mockResolvedValue({
      checked: 5,
      notificationsSent: 2,
      errors: [],
    });
    timerAutoPauseSweepMock.mockResolvedValue({
      checked: 4,
      paused: 2,
      closedAtShiftEnd: 1,
      skipped: 1,
      errors: [],
    });
    overdueReminderSweepMock.mockResolvedValue({
      checked: 6,
      notified: 2,
      alreadyNotifiedToday: 3,
      skippedNoAssignee: 1,
      errors: [],
    });

    const response = await POST(req({ "x-cron-secret": CRON_SECRET }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      ok: true,
      activity: { checked: 5, active: 3, idle: 1, reminded: 1, errors: [] },
      weeklyTarget: { checked: 5, notificationsSent: 2, errors: [] },
      timerAutoPause: {
        checked: 4,
        paused: 2,
        closedAtShiftEnd: 1,
        skipped: 1,
        errors: [],
      },
      overdueReminder: {
        checked: 6,
        notified: 2,
        alreadyNotifiedToday: 3,
        skippedNoAssignee: 1,
        errors: [],
      },
    });
    expect(sweepMock).toHaveBeenCalledTimes(1);
    expect(weeklyTargetSweepMock).toHaveBeenCalledTimes(1);
    expect(timerAutoPauseSweepMock).toHaveBeenCalledTimes(1);
    expect(overdueReminderSweepMock).toHaveBeenCalledTimes(1);
  });

  it("nunca vaza o CRON_SECRET na resposta", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    sweepMock.mockResolvedValue({
      checked: 0,
      active: 0,
      idle: 0,
      reminded: 0,
      errors: [],
    });

    const response = await POST(req({ "x-cron-secret": CRON_SECRET }));
    const serialized = JSON.stringify(await response.json());

    expect(serialized).not.toContain(CRON_SECRET);
  });
});
