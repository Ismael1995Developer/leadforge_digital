import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/tickets/escalation", () => ({
  runTicketApprovalEscalationSweep: vi.fn(),
}));

import { runTicketApprovalEscalationSweep } from "@backend/lib/tickets/escalation";
import { POST } from "./route";

const CRON_SECRET = "segredo-de-teste-nao-real";
const sweepMock = runTicketApprovalEscalationSweep as unknown as ReturnType<
  typeof vi.fn
>;

function req(headers: Record<string, string> = {}, query = ""): NextRequest {
  return new NextRequest(
    `http://localhost/api/cron/tickets-aprovacao-escalonamento${query}`,
    { method: "POST", headers },
  );
}

beforeEach(() => {
  sweepMock.mockReset();
  sweepMock.mockResolvedValue({
    dryRun: false,
    checked: 3,
    escalated: 1,
    emailFailed: 0,
    legacyWithoutSnapshot: 0,
    partial: false,
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/cron/tickets-aprovacao-escalonamento", () => {
  it("503 sem CRON_SECRET — a rotina fica desligada, nunca aberta", async () => {
    // Sem segredo configurado, aceitar a chamada deixaria qualquer pessoa
    // disparar e-mails de autorização de gasto.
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
      checked: 3,
      escalated: 1,
      emailFailed: 0,
      legacyWithoutSnapshot: 0,
      partial: false,
    });
    expect(sweepMock).toHaveBeenCalledTimes(1);
    expect(sweepMock).toHaveBeenCalledWith({ dryRun: false });
  });

  it("?dryRun=1 pede SIMULAÇÃO — e só com o segredo certo", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);

    // Sem segredo, a simulação também é recusada: não há caminho aberto.
    expect((await POST(req({}, "?dryRun=1"))).status).toBe(401);
    expect(sweepMock).not.toHaveBeenCalled();

    const res = await POST(req({ "x-cron-secret": CRON_SECRET }, "?dryRun=1"));
    expect(res.status).toBe(200);
    expect(sweepMock).toHaveBeenCalledWith({ dryRun: true });
  });

  it("qualquer outro valor de dryRun NÃO liga a simulação nem a desliga por engano", async () => {
    // Só "1" simula. "true", "0" ou lixo executam de verdade — e é o que se
    // espera de um cron: o padrão é agir; simular é pedido explícito.
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    for (const v of ["", "0", "true", "yes"]) {
      sweepMock.mockClear();
      await POST(req({ "x-cron-secret": CRON_SECRET }, `?dryRun=${v}`));
      expect(sweepMock).toHaveBeenCalledWith({ dryRun: false });
    }
  });
});
