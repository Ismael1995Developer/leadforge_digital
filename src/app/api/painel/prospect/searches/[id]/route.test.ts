import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// A exclusão em si é testada com Postgres real em
// `prospect/scrape/repository.searches.integration.test.ts`; aqui só se
// verifica a FIAÇÃO da rota: guard de admin antes de qualquer exclusão.
vi.mock("@backend/lib/auth-guard", () => ({
  requireAdmin: vi.fn(),
}));
vi.mock("@backend/lib/prospect/scrape/repository", () => ({
  deleteProspectSearch: vi.fn(),
}));

import { requireAdmin } from "@backend/lib/auth-guard";
import { deleteProspectSearch } from "@backend/lib/prospect/scrape/repository";
import { ConflictError, ForbiddenError } from "@backend/lib/api";
import { DELETE } from "./route";

const requireAdminMock = requireAdmin as unknown as ReturnType<typeof vi.fn>;
const deleteMock = deleteProspectSearch as unknown as ReturnType<typeof vi.fn>;

const params = { params: Promise.resolve({ id: "search-1" }) };
const req = () =>
  new NextRequest("http://localhost/api/painel/prospect/searches/search-1", {
    method: "DELETE",
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DELETE /api/painel/prospect/searches/:id", () => {
  it("colaborador recebe 403 e nada é excluído", async () => {
    requireAdminMock.mockRejectedValue(new ForbiddenError());

    const res = await DELETE(req(), params);

    expect(res.status).toBe(403);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("admin exclui e o autor vai para a trilha", async () => {
    requireAdminMock.mockResolvedValue({ id: "admin-1", role: "admin" });
    const result = {
      searchId: "search-1",
      companiesDeleted: 3,
      convertedCompanies: 1,
      jobsDeleted: 2,
    };
    deleteMock.mockResolvedValue(result);

    const res = await DELETE(req(), params);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    expect(deleteMock).toHaveBeenCalledWith("search-1", "admin-1");
  });

  it("busca em andamento vira 409 com a mensagem do domínio", async () => {
    requireAdminMock.mockResolvedValue({ id: "admin-1", role: "admin" });
    deleteMock.mockRejectedValue(new ConflictError("Busca em andamento."));

    const res = await DELETE(req(), params);

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Busca em andamento." });
  });
});
