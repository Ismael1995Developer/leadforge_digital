import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConflictError } from "@backend/lib/api";
import { PostizProviderError } from "./postiz-provider";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  publish: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("@backend/lib/prisma", () => ({
  prisma: { $queryRaw: mocks.queryRaw },
}));

// Mock completo (sem importOriginal): o módulo real puxa ./repository ->
// @/auth -> next-auth, que não carrega fora do runtime do Next.
vi.mock("./postiz-publish", () => ({
  POSTIZ_OUTCOME_UNKNOWN_CODE: "POSTIZ_OUTCOME_UNKNOWN",
  publishPostizTextNow: mocks.publish,
}));

vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: mocks.logWarn,
}));

import { dispatchDuePostizJobs } from "./postiz-scheduler";

const due = [
  { id: "job-1", tenantId: "tenant-a", space: "marketing" },
  { id: "job-2", tenantId: "tenant-a", space: "marketing" },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.queryRaw.mockResolvedValue(due);
  mocks.publish.mockResolvedValue({ id: "job-1", status: "PUBLICADO" });
});

describe("dispatchDuePostizJobs", () => {
  it("publica cada job vencido como disparo automático (sem usuário solicitante)", async () => {
    const summary = await dispatchDuePostizJobs();

    expect(summary).toEqual({
      selecionados: 2,
      publicados: 2,
      falhas: 0,
      ignorados: 0,
    });
    expect(mocks.publish).toHaveBeenCalledWith({
      jobId: "job-1",
      tenantId: "tenant-a",
      space: "marketing",
      requestedById: null,
    });
  });

  it("falha de um job não interrompe o lote", async () => {
    mocks.publish
      .mockRejectedValueOnce(
        new PostizProviderError("RATE_LIMIT", "limite", 429, false),
      )
      .mockResolvedValueOnce({ id: "job-2", status: "PUBLICADO" });

    const summary = await dispatchDuePostizJobs();

    expect(summary).toMatchObject({
      selecionados: 2,
      publicados: 1,
      falhas: 1,
    });
    expect(mocks.publish).toHaveBeenCalledTimes(2);
  });

  it("perder o claim numa corrida conta como ignorado, não como falha", async () => {
    mocks.publish.mockRejectedValue(
      new ConflictError("Este job já está sendo publicado."),
    );

    const summary = await dispatchDuePostizJobs();

    expect(summary).toMatchObject({
      selecionados: 2,
      publicados: 0,
      falhas: 0,
      ignorados: 2,
    });
  });

  it("registra o erro do provider sem vazar detalhe interno", async () => {
    mocks.publish.mockRejectedValue(
      new PostizProviderError(
        "NETWORK",
        "Não foi possível alcançar o Postiz.",
        undefined,
        true,
      ),
    );

    await dispatchDuePostizJobs();

    expect(mocks.logWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "scheduled-publish-failed",
        metadata: expect.objectContaining({
          providerStatus: "NETWORK",
          outcomeUnknown: true,
        }),
      }),
    );
  });

  it("nada vencido não chama o provider", async () => {
    mocks.queryRaw.mockResolvedValue([]);

    await expect(dispatchDuePostizJobs()).resolves.toEqual({
      selecionados: 0,
      publicados: 0,
      falhas: 0,
      ignorados: 0,
    });
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});
