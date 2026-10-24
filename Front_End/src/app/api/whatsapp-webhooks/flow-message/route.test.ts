/**
 * Webhook que inicia o fluxo: se o envio do 1º passo falha, ele volta para a
 * instância e o cron tenta de novo (antes se perdia). Sem Postgres: o motor e
 * o gateway são mockados.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/whatsapp/flows/repository", () => ({
  startInstanceIfNeeded: vi.fn(),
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
  cancelFlowInstanceOnPausedSend,
  rescheduleFailedFlowStep,
  startInstanceIfNeeded,
  type FlowSendJob,
} from "@backend/lib/whatsapp/flows/repository";
import { GatewayError, gwJson } from "@backend/lib/whatsapp/gateway";
import { logWarn } from "@backend/lib/observability/logger";
import { POST } from "./route";

const startMock = vi.mocked(startInstanceIfNeeded);
const rescheduleMock = vi.mocked(rescheduleFailedFlowStep);
const cancelMock = vi.mocked(cancelFlowInstanceOnPausedSend);
const gwJsonMock = vi.mocked(gwJson);

const JOB: FlowSendJob = {
  account: "marketing",
  jid: "5511999990000@s.whatsapp.net",
  text: "bem-vindo",
  flowId: "flow-1",
  instanceId: "inst-1",
  stepIndex: 0,
};

function webhook() {
  return new NextRequest(
    "http://localhost/api/whatsapp-webhooks/flow-message",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-wpp-flow-secret": "segredo-de-teste",
      },
      body: JSON.stringify({ account: JOB.account, jid: JOB.jid }),
    },
  );
}

beforeEach(() => {
  vi.stubEnv("WPP_FLOW_WEBHOOK_SECRET", "segredo-de-teste");
  vi.clearAllMocks();
  startMock.mockResolvedValue(JOB);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/whatsapp-webhooks/flow-message", () => {
  it("1º passo não enviado volta para a instância e fica no log técnico", async () => {
    gwJsonMock.mockRejectedValue(new GatewayError(409, "Sessão não conectada"));

    const res = await POST(webhook());

    expect(await res.json()).toMatchObject({
      started: true,
      sendError: "Sessão não conectada",
    });
    expect(rescheduleMock).toHaveBeenCalledWith(JOB);
    expect(vi.mocked(logWarn)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "first-step-send" }),
    );
  });

  it("conta com envio pausado: o fluxo é encerrado, não reagendado", async () => {
    gwJsonMock.mockRejectedValue(
      new GatewayError(423, "Envio pausado nesta conta.", "SEND_PAUSED"),
    );

    const res = await POST(webhook());

    expect(await res.json()).toMatchObject({ started: true, sendPaused: true });
    expect(cancelMock).toHaveBeenCalledWith(JOB);
    expect(rescheduleMock).not.toHaveBeenCalled();
  });

  it("1º passo enviado: a instância segue como está", async () => {
    gwJsonMock.mockResolvedValue({ message: {} });

    await POST(webhook());

    expect(rescheduleMock).not.toHaveBeenCalled();
  });
});
