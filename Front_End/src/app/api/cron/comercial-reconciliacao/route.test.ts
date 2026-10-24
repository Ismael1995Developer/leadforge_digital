import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/comercial/reconciliacao", () => ({
  reconcileAcceptedProposals: vi.fn(),
  reconcilePaidInitialCharges: vi.fn(),
  reconcileMissingKickoffTasks: vi.fn(),
  listActiveTenantIds: vi.fn(),
}));

import {
  reconcileAcceptedProposals,
  reconcilePaidInitialCharges,
  reconcileMissingKickoffTasks,
  listActiveTenantIds,
} from "@backend/lib/comercial/reconciliacao";
import { SPACE_IDS } from "@backend/lib/spaces/config";
import { POST } from "./route";

const CRON_SECRET = "segredo-de-teste-nao-real";

const acceptedMock = reconcileAcceptedProposals as unknown as ReturnType<
  typeof vi.fn
>;
const paidMock = reconcilePaidInitialCharges as unknown as ReturnType<
  typeof vi.fn
>;
const kickoffMock = reconcileMissingKickoffTasks as unknown as ReturnType<
  typeof vi.fn
>;
const listTenantsMock = listActiveTenantIds as unknown as ReturnType<
  typeof vi.fn
>;

function req(
  headers: Record<string, string> = { "x-cron-secret": CRON_SECRET },
): NextRequest {
  return new NextRequest("http://localhost/api/cron/comercial-reconciliacao", {
    method: "POST",
    headers,
  });
}

beforeEach(() => {
  acceptedMock.mockReset();
  paidMock.mockReset();
  kickoffMock.mockReset();
  listTenantsMock.mockReset();
  acceptedMock.mockResolvedValue({
    scanned: 0,
    repaired: 0,
    noop: 0,
    failed: 0,
  });
  paidMock.mockResolvedValue({ scanned: 0, repaired: 0, noop: 0, failed: 0 });
  kickoffMock.mockResolvedValue({
    scanned: 0,
    repaired: 0,
    noop: 0,
    failed: 0,
  });
  listTenantsMock.mockResolvedValue(["leadforge"]);
  vi.stubEnv("CRON_SECRET", CRON_SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/cron/comercial-reconciliacao (PR9C item 9)", () => {
  it("sem CRON_SECRET configurado → 503, nenhum reconciliador chamado", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const res = await POST(req());
    expect(res.status).toBe(503);
    expect(acceptedMock).not.toHaveBeenCalled();
    expect(paidMock).not.toHaveBeenCalled();
  });

  it("secret ausente/errado → 401, nenhum reconciliador chamado", async () => {
    const res = await POST(req({}));
    expect(res.status).toBe(401);
    expect(acceptedMock).not.toHaveBeenCalled();
    expect(kickoffMock).not.toHaveBeenCalled();

    const resWrong = await POST(req({ "x-cron-secret": "errado" }));
    expect(resWrong.status).toBe(401);
    expect(acceptedMock).not.toHaveBeenCalled();
    expect(kickoffMock).not.toHaveBeenCalled();
  });

  it("secret correto → chama os 3 reconciliadores pra CADA space de SPACE_IDS, nunca recebe tenant/space do corpo", async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);

    expect(acceptedMock).toHaveBeenCalledTimes(SPACE_IDS.length);
    expect(paidMock).toHaveBeenCalledTimes(SPACE_IDS.length);
    // Só 1 tenant ativo neste teste ("leadforge") — kickoff roda 1x por space.
    expect(kickoffMock).toHaveBeenCalledTimes(SPACE_IDS.length);
    for (const space of SPACE_IDS) {
      expect(acceptedMock).toHaveBeenCalledWith({ space, limit: 50 });
      expect(paidMock).toHaveBeenCalledWith({ space, limit: 50 });
      expect(kickoffMock).toHaveBeenCalledWith({
        tenantId: "leadforge",
        space,
        limit: 50,
      });
    }
  });

  it("correção pós-#294 (item 10) — 2 tenants ativos: kickoff roda pra CADA (tenant × space); os outros 2 reconciliadores continuam rodando só 1x por space (tenant único padrão)", async () => {
    listTenantsMock.mockResolvedValue(["leadforge", "tenant-B"]);

    const res = await POST(req());
    expect(res.status).toBe(200);

    expect(acceptedMock).toHaveBeenCalledTimes(SPACE_IDS.length);
    expect(paidMock).toHaveBeenCalledTimes(SPACE_IDS.length);
    expect(kickoffMock).toHaveBeenCalledTimes(SPACE_IDS.length * 2);
    for (const space of SPACE_IDS) {
      expect(kickoffMock).toHaveBeenCalledWith({
        tenantId: "leadforge",
        space,
        limit: 50,
      });
      expect(kickoffMock).toHaveBeenCalledWith({
        tenantId: "tenant-B",
        space,
        limit: 50,
      });
    }
  });

  it("agrega scanned/repaired/noop/failed de todos os spaces na resposta (inclusive missingKickoffTasks, PR11)", async () => {
    acceptedMock.mockImplementation(async ({ space }: { space: string }) =>
      space === SPACE_IDS[0]
        ? { scanned: 3, repaired: 1, noop: 2, failed: 0 }
        : { scanned: 0, repaired: 0, noop: 0, failed: 0 },
    );
    paidMock.mockImplementation(async ({ space }: { space: string }) =>
      space === SPACE_IDS[0]
        ? { scanned: 5, repaired: 2, noop: 3, failed: 1 }
        : { scanned: 0, repaired: 0, noop: 0, failed: 0 },
    );
    kickoffMock.mockImplementation(async ({ space }: { space: string }) =>
      space === SPACE_IDS[0]
        ? { scanned: 7, repaired: 4, noop: 3, failed: 0 }
        : { scanned: 0, repaired: 0, noop: 0, failed: 0 },
    );

    const res = await POST(req());
    const body = await res.json();

    expect(body.ok).toBe(true);
    expect(body.acceptedProposals).toEqual({
      scanned: 3,
      repaired: 1,
      noop: 2,
      failed: 0,
    });
    expect(body.paidInitialCharges).toEqual({
      scanned: 5,
      repaired: 2,
      noop: 3,
      failed: 1,
    });
    expect(body.missingKickoffTasks).toEqual({
      scanned: 7,
      repaired: 4,
      noop: 3,
      failed: 0,
    });
  });
});
