import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/auth-guard", () => ({ requireAuth: vi.fn() }));
vi.mock("@backend/lib/clientLogos/repository", () => ({
  listClientLogos: vi.fn(),
  createClientLogo: vi.fn(),
}));

import { NextRequest } from "next/server";
import { UnauthorizedError } from "@backend/lib/api";
import { requireAuth } from "@backend/lib/auth-guard";
import { createClientLogo } from "@backend/lib/clientLogos/repository";
import { POST } from "./route";

beforeEach(() => vi.clearAllMocks());

function request() {
  const form = new FormData();
  form.set("nome", "Acme");
  form.set("file", new File([new Uint8Array([1])], "a.png"));
  return new NextRequest("http://localhost/api/painel/logos-clientes", {
    method: "POST",
    body: form,
  });
}

describe("POST /api/painel/logos-clientes", () => {
  it("sem sessão: 401 e nada é gravado", async () => {
    vi.mocked(requireAuth).mockRejectedValue(new UnauthorizedError());
    const res = await POST(request());
    expect(res.status).toBe(401);
    expect(createClientLogo).not.toHaveBeenCalled();
  });
});
