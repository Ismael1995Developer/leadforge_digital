import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// A deduplicação tem suíte com Postgres real (prospect/scrape/
// repository.integration); aqui só a borda: o que é descartado, o que é
// recusado e o que vai para o log técnico.
vi.mock("@backend/lib/security/prospect-worker-auth", () => ({
  requireProspectWorkerAuth: vi.fn(),
}));
vi.mock("@backend/lib/prospect/scrape/repository", () => ({
  appendScrapeResults: vi.fn(),
}));
vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

import { appendScrapeResults } from "@backend/lib/prospect/scrape/repository";
import { logWarn } from "@backend/lib/observability/logger";
import { POST } from "./route";

const appendMock = appendScrapeResults as unknown as ReturnType<typeof vi.fn>;
const logWarnMock = logWarn as unknown as ReturnType<typeof vi.fn>;

const params = { params: Promise.resolve({ id: "job-1" }) };
const post = (body: unknown) =>
  new NextRequest(
    "http://localhost/api/internal/prospect/scrape-jobs/job-1/results",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );

beforeEach(() => {
  vi.clearAllMocks();
  appendMock.mockResolvedValue({ created: 1, merged: 0 });
});

describe("POST .../scrape-jobs/:id/results", () => {
  it("campo opcional inválido não derruba: 200, campo descartado e anotado", async () => {
    const res = await POST(
      post({
        workerId: "w1",
        empresas: [
          {
            externalId: "0x1:0x2",
            name: "Pet Shop",
            state: "Rio Grande do Sul",
          },
        ],
      }),
      params,
    );

    expect(res.status).toBe(200);
    const [, , empresas] = appendMock.mock.calls[0];
    expect(empresas[0].state).toBeUndefined();
    expect(empresas[0].droppedFields).toEqual(["state"]);
    expect(logWarnMock).not.toHaveBeenCalled();
  });

  it("identidade inválida: 400 e log técnico com caminho e código — nunca o valor", async () => {
    const segredoDeTerceiro = "x".repeat(301);
    const res = await POST(
      post({
        workerId: "w1",
        empresas: [{ externalId: segredoDeTerceiro, name: "Empresa" }],
      }),
      params,
    );

    expect(res.status).toBe(400);
    expect(appendMock).not.toHaveBeenCalled();
    expect(logWarnMock).toHaveBeenCalledTimes(1);
    const entrada = logWarnMock.mock.calls[0][0];
    expect(entrada).toMatchObject({
      scope: "prospect.scrape.worker",
      action: "results_rejected",
      requestId: "job-1",
    });
    expect(entrada.metadata.issues).toEqual([
      { path: "empresas.0.externalId", code: "too_big" },
    ]);
    expect(JSON.stringify(entrada)).not.toContain(segredoDeTerceiro);
  });
});
