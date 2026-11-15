import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const authMock = vi.fn();
vi.mock("@/auth", () => ({ auth: () => authMock() }));

import { GET } from "./route";

function call(query: string) {
  return GET(
    new NextRequest(`http://localhost:3000/assinar?${query}`, {
      headers: { host: "localhost:3000" },
    }),
  );
}

beforeEach(() => {
  authMock.mockReset();
});

describe("GET /assinar", () => {
  it("sem sessão vai para o cadastro com produto, plano e ciclo", async () => {
    authMock.mockResolvedValue(null);
    const res = await call("produto=erp_juridico&plano=plus&ciclo=yearly");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/cadastro?produto=erp_juridico&plano=plus&ciclo=yearly",
    );
  });

  it("com sessão vai direto para /conta/plano", async () => {
    authMock.mockResolvedValue({ user: { id: "u1" } });
    const res = await call("produto=erp_juridico&plano=premium&ciclo=monthly");
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/conta/plano?produto=erp_juridico&plano=premium&ciclo=monthly",
    );
  });

  it("basic vira o pacote free e o apelido legispro vira o produto", async () => {
    authMock.mockResolvedValue({ user: { id: "u1" } });
    const res = await call("produto=legispro&plano=basic&ciclo=monthly");
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/conta/plano?produto=erp_juridico&plano=free&ciclo=monthly",
    );
  });

  it("descarta o que não é da lista fechada e nunca repassa preço", async () => {
    authMock.mockResolvedValue(null);
    const res = await call(
      "produto=erp_juridico&plano=ouro&ciclo=monthly&preco=1&next=//evil.test",
    );
    const location = String(res.headers.get("location"));
    expect(location).toBe(
      "http://localhost:3000/cadastro?produto=erp_juridico",
    );
    expect(location).not.toContain("evil");
  });

  it("produto desconhecido é 404", async () => {
    const res = await call("produto=outro");
    expect(res.status).toBe(404);
  });
});
