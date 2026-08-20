import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/tarefas/activity-monitor", () => ({
  runActivityMonitorSweep: vi.fn(),
}));

import { runActivityMonitorSweep } from "@/lib/tarefas/activity-monitor";
import { POST } from "./route";

const CRON_SECRET = "segredo-de-teste-nao-real";

const sweepMock = runActivityMonitorSweep as unknown as ReturnType<
  typeof vi.fn
>;

function req(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost/api/cron/tarefas-atividade", {
    method: "POST",
    headers,
  });
}

beforeEach(() => {
  sweepMock.mockReset();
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
  });

  it("header ausente → 401, nunca roda a varredura", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);

    const response = await POST(req());
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error).toBe("Não autorizado.");
    expect(sweepMock).not.toHaveBeenCalled();
  });

  it("header errado → 401, nunca roda a varredura", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);

    const response = await POST(req({ "x-cron-secret": "errado" }));

    expect(response.status).toBe(401);
    expect(sweepMock).not.toHaveBeenCalled();
  });

  it("header correto → roda a varredura e devolve o resumo (checked/active/idle/reminded/errors)", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    sweepMock.mockResolvedValue({
      checked: 5,
      active: 3,
      idle: 1,
      reminded: 1,
      errors: [],
    });

    const response = await POST(req({ "x-cron-secret": CRON_SECRET }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      ok: true,
      checked: 5,
      active: 3,
      idle: 1,
      reminded: 1,
      errors: [],
    });
    expect(sweepMock).toHaveBeenCalledTimes(1);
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
