import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/tickets/queue-sweep", () => ({
  runTicketQueueSweep: vi.fn(),
}));

import { runTicketQueueSweep } from "@backend/lib/tickets/queue-sweep";
import { POST } from "./route";

const CRON_SECRET = "segredo-de-teste-nao-real";
const sweepMock = runTicketQueueSweep as unknown as ReturnType<typeof vi.fn>;

function req(headers: Record<string, string> = {}, query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/cron/tickets-fila-sla${query}`, {
    method: "POST",
    headers,
  });
}

beforeEach(() => {
  sweepMock.mockReset();
  sweepMock.mockResolvedValue({
    dryRun: false,
    partial: false,
    queueEnteredChecked: 2,
    queueEnteredSent: 1,
    queueEnteredFailed: 1,
    executionStartedChecked: 1,
    executionStartedSent: 1,
    executionStartedFailed: 0,
    slaAtRiskNotified: 0,
    slaBreachedNotified: 0,
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/cron/tickets-fila-sla", () => {
  it("503 sem CRON_SECRET — a rotina fica desligada, nunca aberta", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const res = await POST(req({ "x-cron-secret": "qualquer" }));
    expect(res.status).toBe(503);
    expect(sweepMock).not.toHaveBeenCalled();
  });

  it("401 com segredo ausente ou errado", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    expect((await POST(req())).status).toBe(401);
    expect((await POST(req({ "x-cron-secret": "errado" }))).status).toBe(401);
    expect(sweepMock).not.toHaveBeenCalled();
  });

  it("200 com o segredo certo, devolvendo o resumo do ciclo", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    const res = await POST(req({ "x-cron-secret": CRON_SECRET }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      dryRun: false,
      partial: false,
      queueEnteredChecked: 2,
      queueEnteredSent: 1,
      queueEnteredFailed: 1,
      executionStartedChecked: 1,
      executionStartedSent: 1,
      executionStartedFailed: 0,
      slaAtRiskNotified: 0,
      slaBreachedNotified: 0,
    });
    expect(sweepMock).toHaveBeenCalledTimes(1);
    expect(sweepMock).toHaveBeenCalledWith({ dryRun: false });
  });

  it("?dryRun=1 pede SIMULAÇÃO — e só com o segredo certo", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);

    expect((await POST(req({}, "?dryRun=1"))).status).toBe(401);
    expect(sweepMock).not.toHaveBeenCalled();

    const res = await POST(req({ "x-cron-secret": CRON_SECRET }, "?dryRun=1"));
    expect(res.status).toBe(200);
    expect(sweepMock).toHaveBeenCalledWith({ dryRun: true });
  });

  it("qualquer outro valor de dryRun NÃO liga a simulação nem a desliga por engano", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    for (const v of ["", "0", "true", "yes"]) {
      sweepMock.mockClear();
      await POST(req({ "x-cron-secret": CRON_SECRET }, `?dryRun=${v}`));
      expect(sweepMock).toHaveBeenCalledWith({ dryRun: false });
    }
  });
});
