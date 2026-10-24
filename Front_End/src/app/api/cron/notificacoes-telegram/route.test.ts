import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/notificacoes/telegramDispatch", () => ({
  runTelegramDispatchSweep: vi.fn(),
}));

import { runTelegramDispatchSweep } from "@backend/lib/notificacoes/telegramDispatch";
import { POST } from "./route";

function post(secret?: string) {
  return POST(
    new NextRequest("http://localhost/api/cron/notificacoes-telegram", {
      method: "POST",
      headers: secret ? { "x-cron-secret": secret } : {},
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "segredo-do-cron");
  vi.mocked(runTelegramDispatchSweep).mockReset();
  vi.mocked(runTelegramDispatchSweep).mockResolvedValue({
    checked: 1,
    sent: 1,
    failed: 0,
    skipped: 0,
    disabled: false,
    halted: null,
    errors: [],
  });
});

afterEach(() => vi.unstubAllEnvs());

describe("POST /api/cron/notificacoes-telegram", () => {
  it("sem CRON_SECRET: 503 e a varredura não roda", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await post("qualquer")).status).toBe(503);
    expect(runTelegramDispatchSweep).not.toHaveBeenCalled();
  });

  it("segredo ausente ou errado: 401", async () => {
    expect((await post()).status).toBe(401);
    expect((await post("errado")).status).toBe(401);
    expect(runTelegramDispatchSweep).not.toHaveBeenCalled();
  });

  it("segredo certo: roda a varredura e devolve o resumo", async () => {
    const res = await post("segredo-do-cron");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, sent: 1 });
    expect(runTelegramDispatchSweep).toHaveBeenCalledTimes(1);
  });
});
