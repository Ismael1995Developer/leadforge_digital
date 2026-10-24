/**
 * Cron dos fluxos de WhatsApp: passo cujo envio falhou volta para a
 * instância (antes se perdia — o motor já o tinha marcado como enviado).
 * Sem Postgres: o motor e o gateway são mockados; o comportamento do
 * `rescheduleFailedFlowStep` no banco tem suíte própria
 * (flows/repository.retry.integration.test.ts).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/whatsapp/flows/repository", () => ({
  advanceDueInstances: vi.fn(),
  cancelFlowInstanceOnPausedSend: vi.fn().mockResolvedValue(undefined),
  rescheduleFailedFlowStep: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/whatsapp/gateway", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@backend/lib/whatsapp/gateway")>()),
  gwJson: vi.fn(),
}));
vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn().mockResolvedValue(undefined),
}));

import {
  advanceDueInstances,
  cancelFlowInstanceOnPausedSend,
  rescheduleFailedFlowStep,
  type FlowSendJob,
} from "@backend/lib/whatsapp/flows/repository";
import { GatewayError, gwJson } from "@backend/lib/whatsapp/gateway";
import { logWarn } from "@backend/lib/observability/logger";
import { POST } from "./route";

const advanceMock = vi.mocked(advanceDueInstances);
const rescheduleMock = vi.mocked(rescheduleFailedFlowStep);
const cancelMock = vi.mocked(cancelFlowInstanceOnPausedSend);
const gwJsonMock = vi.mocked(gwJson);
const logWarnMock = vi.mocked(logWarn);

function job(n: number): FlowSendJob {
  return {
    account: "marketing",
    jid: `55119999000${n}@s.whatsapp.net`,
    text: `passo ${n}`,
    flowId: "flow-1",
    instanceId: `inst-${n}`,
    stepIndex: 1,
  };
}

function cronRequest() {
  return new NextRequest("http://localhost/api/cron/wa-flows", {
    method: "POST",
    headers: { "x-cron-secret": "segredo-de-teste" },
  });
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "segredo-de-teste");
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/cron/wa-flows", () => {
  it("envio que falhou devolve o passo à instância e registra no log técnico", async () => {
    advanceMock.mockResolvedValue([job(1), job(2)]);
    gwJsonMock
      .mockResolvedValueOnce({ message: {} })
      .mockRejectedValueOnce(new GatewayError(409, "Sessão não conectada"));

    const res = await POST(cronRequest());

    expect(await res.json()).toMatchObject({
      advanced: 2,
      sent: 1,
      failed: 1,
    });
    expect(rescheduleMock).toHaveBeenCalledTimes(1);
    expect(rescheduleMock).toHaveBeenCalledWith(job(2));
    expect(logWarnMock).toHaveBeenCalledWith(
      expect.objectContaining({ scope: "whatsapp.flows", action: "cron-send" }),
    );
  });

  it("conta com envio pausado: encerra o fluxo, não reagenda para depois", async () => {
    advanceMock.mockResolvedValue([job(1), job(2)]);
    gwJsonMock
      .mockRejectedValueOnce(
        new GatewayError(423, "Envio pausado nesta conta.", "SEND_PAUSED"),
      )
      .mockResolvedValueOnce({ message: {} });

    const res = await POST(cronRequest());

    expect(await res.json()).toMatchObject({ sent: 1, failed: 0, paused: 1 });
    expect(cancelMock).toHaveBeenCalledWith(job(1));
    expect(rescheduleMock).not.toHaveBeenCalled();
    expect(logWarnMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "cron-send-paused" }),
    );
  });

  it("tudo enviado: nada é devolvido nem registrado", async () => {
    advanceMock.mockResolvedValue([job(1)]);
    gwJsonMock.mockResolvedValue({ message: {} });

    const res = await POST(cronRequest());

    expect(await res.json()).toMatchObject({ sent: 1, failed: 0 });
    expect(rescheduleMock).not.toHaveBeenCalled();
    expect(logWarnMock).not.toHaveBeenCalled();
  });
});
