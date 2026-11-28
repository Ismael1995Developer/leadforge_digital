import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const authMock = vi.fn();
vi.mock("@/auth", () => ({ auth: () => authMock() }));

const countClick = vi.fn();
vi.mock("@backend/lib/saas-referral/click", () => ({
  trackReferralClick: (...args: unknown[]) => countClick(...args),
}));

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
  countClick.mockReset();
});

describe("GET /assinar", () => {
  // Feature-036: o LegisPro vai para o checkout único, com ou sem sessão.
  it("LegisPro sem sessão abre o checkout com plano e ciclo marcados", async () => {
    authMock.mockResolvedValue(null);
    const res = await call("produto=erp_juridico&plano=plus&ciclo=yearly");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/checkout?produto=erp_juridico&plano=plus&ciclo=yearly",
    );
  });

  it("LegisPro com sessão também vai ao checkout (não à grade nem a um cadastro novo)", async () => {
    authMock.mockResolvedValue({ user: { id: "u1" } });
    const res = await call("produto=erp_juridico&plano=premium&ciclo=monthly");
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/checkout?produto=erp_juridico&plano=premium&ciclo=monthly",
    );
  });

  // Bug-044: o Basic é pago; a URL nunca troca para `plano=free`.
  it("basic continua basic na URL e o apelido legispro vira o produto", async () => {
    authMock.mockResolvedValue(null);
    const res = await call("produto=legispro&plano=basic&ciclo=monthly");
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/checkout?produto=erp_juridico&plano=basic&ciclo=monthly",
    );
    const direct = await call("produto=erp_juridico&plano=basic&ciclo=monthly");
    expect(direct.headers.get("location")).toBe(
      "http://localhost:3000/checkout?produto=erp_juridico&plano=basic&ciclo=monthly",
    );
  });

  it("descarta o que não é da lista fechada e nunca repassa preço", async () => {
    authMock.mockResolvedValue(null);
    const res = await call(
      "produto=erp_juridico&plano=ouro&ciclo=monthly&preco=1&next=//evil.test",
    );
    const location = String(res.headers.get("location"));
    expect(location).toBe(
      "http://localhost:3000/checkout?produto=erp_juridico",
    );
    expect(location).not.toContain("evil");
    expect(location).not.toContain("preco");
  });

  it("o Flow continua como antes: cadastro sem sessão, /conta/plano com sessão", async () => {
    authMock.mockResolvedValue(null);
    expect(
      (
        await call("produto=leadforge_flow&plano=plus&ciclo=monthly")
      ).headers.get("location"),
    ).toBe(
      "http://localhost:3000/cadastro?produto=leadforge_flow&plano=plus&ciclo=monthly",
    );
    authMock.mockResolvedValue({ user: { id: "u1" } });
    expect(
      (
        await call("produto=leadforge_flow&plano=plus&ciclo=monthly")
      ).headers.get("location"),
    ).toBe(
      "http://localhost:3000/conta/plano?produto=leadforge_flow&plano=plus&ciclo=monthly",
    );
  });

  it("produto desconhecido é 404", async () => {
    const res = await call("produto=outro");
    expect(res.status).toBe(404);
  });

  // Feature-038.1: cookie de indicação definido pelo servidor, 30 dias.
  it("ref válido e ativo vira cookie lf_ref de 30 dias, HttpOnly, e conta um acesso", async () => {
    authMock.mockResolvedValue(null);
    countClick.mockResolvedValue("ABCDEFGH");
    const res = await call("produto=erp_juridico&ref=abcdefgh");
    expect(countClick).toHaveBeenCalledTimes(1);
    expect(countClick.mock.calls[0][0]).toBe("abcdefgh");
    const cookie = String(res.headers.get("set-cookie"));
    expect(cookie).toContain("lf_ref=ABCDEFGH");
    expect(cookie).toContain("Max-Age=2592000");
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    // O código nunca vai para a URL de destino.
    expect(String(res.headers.get("location"))).not.toContain("ABCDEFGH");
  });

  it("ref desconhecido ou fora do formato não grava cookie", async () => {
    authMock.mockResolvedValue(null);
    countClick.mockResolvedValue(null);
    const unknown = await call("produto=erp_juridico&ref=ZZZZZZZZ");
    expect(unknown.headers.get("set-cookie")).toBeNull();
    const malformed = await call("produto=erp_juridico&ref=x");
    expect(malformed.headers.get("set-cookie")).toBeNull();
  });

  // Feature-038.3: o cupom segue para a tela de contratar.
  it("cupom válido segue na URL de destino em maiúsculas; formato ruim é descartado", async () => {
    authMock.mockResolvedValue(null);
    const ok = await call("produto=erp_juridico&cupom=black-friday");
    expect(ok.headers.get("location")).toBe(
      "http://localhost:3000/checkout?produto=erp_juridico&cupom=BLACK-FRIDAY",
    );
    const ruim = await call("produto=erp_juridico&cupom=a%20b%3Cscript%3E");
    expect(String(ruim.headers.get("location"))).not.toContain("cupom");
  });

  it("sem ref, nada é gravado nem contado", async () => {
    authMock.mockResolvedValue(null);
    const res = await call("produto=erp_juridico");
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
