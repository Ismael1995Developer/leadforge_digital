import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// O critério "última execução em FALHA" é testado com Postgres real em
// `prospect/scrape/repository.searches.integration.test.ts`; aqui só a
// FIAÇÃO: guard de admin e validação do corpo antes de excluir.
vi.mock("@backend/lib/auth-guard", () => ({
  requireAdmin: vi.fn(),
}));
vi.mock("@backend/lib/prospect/scrape/repository", () => ({
  deleteFailedProspectSearches: vi.fn(),
}));

import { requireAdmin } from "@backend/lib/auth-guard";
import { deleteFailedProspectSearches } from "@backend/lib/prospect/scrape/repository";
import { ForbiddenError } from "@backend/lib/api";
import { POST } from "./route";

const requireAdminMock = requireAdmin as unknown as ReturnType<typeof vi.fn>;
const deleteMock = deleteFailedProspectSearches as unknown as ReturnType<
  typeof vi.fn
>;

const req = (body: unknown) =>
  new NextRequest(
    "http://localhost/api/painel/prospect/searches/excluir-falhas",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/painel/prospect/searches/excluir-falhas", () => {
  it("colaborador recebe 403 e nada é excluído", async () => {
    requireAdminMock.mockRejectedValue(new ForbiddenError());

    const res = await POST(req({ ids: ["s1"] }));

    expect(res.status).toBe(403);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("lista vazia é 400 — nunca chega a excluir", async () => {
    requireAdminMock.mockResolvedValue({ id: "admin-1", role: "admin" });

    const res = await POST(req({ ids: [] }));

    expect(res.status).toBe(400);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("admin: repassa os ids e devolve excluídas e puladas", async () => {
    requireAdminMock.mockResolvedValue({ id: "admin-1", role: "admin" });
    const result = {
      deleted: [
        {
          searchId: "s1",
          companiesDeleted: 0,
          convertedCompanies: 0,
          jobsDeleted: 1,
        },
      ],
      skipped: [
        { id: "s2", reason: "A última busca desta pesquisa não falhou." },
      ],
    };
    deleteMock.mockResolvedValue(result);

    const res = await POST(req({ ids: ["s1", "s2"] }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    expect(deleteMock).toHaveBeenCalledWith(["s1", "s2"], "admin-1");
  });
});
