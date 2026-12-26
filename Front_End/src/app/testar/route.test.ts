import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const countClick = vi.fn();
vi.mock("@backend/lib/saas-referral/click", () => ({
  trackReferralClick: (...args: unknown[]) => countClick(...args),
}));

import { GET } from "./route";

function call(query: string, host = "localhost:3000") {
  return GET(
    new NextRequest(`http://${host}/testar?${query}`, { headers: { host } }),
  );
}

beforeEach(() => countClick.mockReset());

describe("GET /testar (Feature-074.3)", () => {
  it("LegisPro (ou o apelido) vai à tela do teste, sem plano nem preço", async () => {
    for (const q of [
      "produto=erp_juridico",
      "produto=legispro",
      "",
      "produto=erp_juridico&plano=premium&ciclo=yearly&preco=1",
    ]) {
      const res = await call(q);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(
        "http://localhost:3000/checkout?intencao=teste",
      );
    }
  });

  it("outro produto ou valor fora da lista: 404 (o teste enxuto é só do LegisPro)", async () => {
    expect((await call("produto=leadforge_flow")).status).toBe(404);
    expect((await call("produto=..%2Fadmin")).status).toBe(404);
  });

  it("indicação válida vira o mesmo cookie do /assinar", async () => {
    countClick.mockResolvedValue("ABC123");
    const res = await call("produto=erp_juridico&ref=ABC123");
    expect(res.headers.get("set-cookie")).toContain("ABC123");
  });

  it("convênio (Feature-078): código válido vira cookie httpOnly; vazio ou inválido apaga; sem parâmetro não mexe", async () => {
    const ok = (await call("convenio=parceiro-1")).headers.get("set-cookie")!;
    expect(ok).toContain("lf_convenio=PARCEIRO-1");
    expect(ok).toMatch(/HttpOnly/i);
    for (const q of ["convenio=", "convenio=a%20b%3B"]) {
      expect((await call(q)).headers.get("set-cookie")).toMatch(
        /lf_convenio=;.*Max-Age=0/i,
      );
    }
    expect((await call("")).headers.get("set-cookie") ?? "").not.toContain(
      "lf_convenio",
    );
  });

  it("host fora da lista não redireciona", async () => {
    expect((await call("produto=erp_juridico", "evil.example")).status).toBe(
      404,
    );
  });
});
