import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn().mockResolvedValue(undefined),
}));

import { logWarn } from "@backend/lib/observability/logger";
import {
  SUPPORT_TICKETS_JOB,
  queueSupportTicketsNow,
  triggerEnabled,
  triggerScheduledJobNow,
} from "./trigger";

const ON = { INTERNAL_SCHEDULER: "on", CRON_SECRET: "segredo", PORT: "3100" };

function okFetch(status = 200) {
  return vi.fn().mockResolvedValue(new Response("{}", { status }));
}

const after = vi.fn();

beforeEach(() => {
  after.mockReset();
  vi.mocked(logWarn).mockClear();
});

describe("triggerEnabled", () => {
  it("segue o interruptor do agendador: precisa de on e do segredo", () => {
    expect(triggerEnabled(ON)).toBe(true);
    expect(triggerEnabled({ ...ON, INTERNAL_SCHEDULER: "off" })).toBe(false);
    expect(triggerEnabled({ INTERNAL_SCHEDULER: "on" })).toBe(false);
    expect(triggerEnabled({})).toBe(false);
  });
});

describe("triggerScheduledJobNow", () => {
  it("chama a rota de cron do próprio servidor com o segredo, como o agendador", async () => {
    const fetchImpl = okFetch();
    await expect(
      triggerScheduledJobNow(SUPPORT_TICKETS_JOB, ON, fetchImpl),
    ).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      "http://127.0.0.1:3100/api/cron/saas-suporte-materializar",
    );
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "x-cron-secret": "segredo" });
  });

  it("usa INTERNAL_SCHEDULER_BASE_URL quando definida, sem barra no fim", async () => {
    const fetchImpl = okFetch();
    await triggerScheduledJobNow(
      SUPPORT_TICKETS_JOB,
      { ...ON, INTERNAL_SCHEDULER_BASE_URL: "http://web:3000/" },
      fetchImpl,
    );
    expect(fetchImpl.mock.calls[0][0]).toBe(
      "http://web:3000/api/cron/saas-suporte-materializar",
    );
  });

  it("desligado, não chama nada", async () => {
    const fetchImpl = okFetch();
    await expect(
      triggerScheduledJobNow(SUPPORT_TICKETS_JOB, {}, fetchImpl),
    ).resolves.toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rotina fora da lista do agendador não é chamada", async () => {
    const fetchImpl = okFetch();
    await expect(
      triggerScheduledJobNow("rotina-inexistente", ON, fetchImpl),
    ).resolves.toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("resposta não-2xx: não lança, registra só o status e devolve false", async () => {
    await expect(
      triggerScheduledJobNow(SUPPORT_TICKETS_JOB, ON, okFetch(500)),
    ).resolves.toBe(false);
    expect(logWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: "agendador",
        action: "trigger-failed",
        metadata: { job: SUPPORT_TICKETS_JOB, status: 500, error: "HTTP 500" },
      }),
    );
  });

  it("falha de rede: não lança e devolve false", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    await expect(
      triggerScheduledJobNow(SUPPORT_TICKETS_JOB, ON, fetchImpl),
    ).resolves.toBe(false);
    expect(logWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: {
          job: SUPPORT_TICKETS_JOB,
          status: null,
          error: "falha de rede",
        },
      }),
    );
  });
});

describe("queueSupportTicketsNow", () => {
  it("ligado: agenda a rotina para depois da resposta (after)", () => {
    queueSupportTicketsNow(after, ON);
    expect(after).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledWith(expect.any(Function));
  });

  it("desligado: não agenda nada", () => {
    queueSupportTicketsNow(after, {});
    expect(after).not.toHaveBeenCalled();
  });

  it("fora de uma requisição do Next (after lança): dispara solto, sem lançar", async () => {
    after.mockImplementation(() => {
      throw new Error("after fora do escopo");
    });
    const fetchImpl = okFetch();
    vi.stubGlobal("fetch", fetchImpl);
    try {
      expect(() => queueSupportTicketsNow(after, ON)).not.toThrow();
      await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
