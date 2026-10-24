import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/contratos/repository", () => ({
  listContractsDueForRenewal: vi.fn(),
  renewContract: vi.fn(),
}));
vi.mock("@backend/lib/observability/logger", () => ({
  logError: vi.fn(),
}));

import {
  listContractsDueForRenewal,
  renewContract,
} from "@backend/lib/contratos/repository";
import { logError } from "@backend/lib/observability/logger";
import { POST } from "./route";

const CRON_SECRET = "segredo-de-teste-nao-real";

const listMock = listContractsDueForRenewal as unknown as ReturnType<
  typeof vi.fn
>;
const renewMock = renewContract as unknown as ReturnType<typeof vi.fn>;
const logErrorMock = logError as unknown as ReturnType<typeof vi.fn>;

function req(): NextRequest {
  return new NextRequest("http://localhost/api/cron/contratos-renovacao", {
    method: "POST",
    headers: { "x-cron-secret": CRON_SECRET },
  });
}

beforeEach(() => {
  listMock.mockReset();
  renewMock.mockReset();
  logErrorMock.mockReset();

  logErrorMock.mockResolvedValue(undefined);
  vi.stubEnv("CRON_SECRET", CRON_SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/cron/contratos-renovacao — observabilidade da renovação (Fase 7.9D)", () => {
  it("renovação falha → errors++ preservado, exatamente 1 ERROR com contexto do contrato", async () => {
    const due = {
      id: "contract-1",
      proposalId: "proposal-1",
      endDate: "2026-08-20",
    };
    // Só o primeiro espaço (SPACE_IDS[0] = "marketing") tem contrato devido —
    // os demais voltam vazio pra manter o teste determinístico.
    listMock.mockImplementation(async (space: string) =>
      space === "marketing" ? [due] : [],
    );
    renewMock.mockRejectedValue(new Error("falha simulada na renovação"));

    const res = await POST(req());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.errors).toBe(1);
    expect(body.renewed).toBe(0);

    expect(logErrorMock).toHaveBeenCalledTimes(1);
    const input = logErrorMock.mock.calls[0][0];
    expect(input.scope).toBe("financeiro");
    expect(input.action).toBe("billing-reprocess");
    expect(input.space).toBe("marketing");
    expect(input.metadata).toMatchObject({
      contractId: "contract-1",
      proposalId: "proposal-1",
      renewalDueDate: "2026-08-20",
    });
  });

  it("renovação com sucesso → renewed incrementado, nenhum ERROR", async () => {
    const due = {
      id: "contract-2",
      proposalId: "proposal-2",
      endDate: "2026-08-20",
    };
    listMock.mockImplementation(async (space: string) =>
      space === "marketing" ? [due] : [],
    );
    renewMock.mockResolvedValue({ id: "contract-2" });

    const res = await POST(req());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.renewed).toBe(1);
    expect(body.errors).toBe(0);
    expect(logErrorMock).not.toHaveBeenCalled();
  });

  it("falha do próprio logger (logError rejeita) não altera o comportamento do lote", async () => {
    const due = {
      id: "contract-3",
      proposalId: null,
      endDate: "2026-08-20",
    };
    listMock.mockImplementation(async (space: string) =>
      space === "marketing" ? [due] : [],
    );
    renewMock.mockRejectedValue(new Error("falha simulada"));
    logErrorMock.mockRejectedValue(new Error("logger indisponível"));

    const res = await POST(req());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.errors).toBe(1);
  });

  it("nunca envia PII/secrets ao logger — só os campos de contexto permitidos", async () => {
    const due = {
      id: "contract-4",
      proposalId: "proposal-4",
      endDate: "2026-08-20",
    };
    listMock.mockImplementation(async (space: string) =>
      space === "marketing" ? [due] : [],
    );
    renewMock.mockRejectedValue(new Error("falha simulada"));

    await POST(req());

    expect(logErrorMock).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(logErrorMock.mock.calls[0][0]);
    expect(serialized).not.toContain(CRON_SECRET);
  });
});
