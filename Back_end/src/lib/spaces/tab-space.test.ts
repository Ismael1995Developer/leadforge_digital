import { describe, expect, it, vi } from "vitest";
import { readSpaceCookie, withTabSpace, writeSpaceCookie } from "./tab-space";

const ORIGIN = "https://leadforge.com.br";
const header = (init: RequestInit | undefined) =>
  new Headers(init?.headers).get("x-leadforge-space");

describe("withTabSpace (Bug-009)", () => {
  it("marca requisição da mesma origem com o espaço da aba", () => {
    expect(
      header(withTabSpace("/api/painel/tarefas", undefined, "solar", ORIGIN)),
    ).toBe("solar");
    expect(
      header(
        withTabSpace(
          `${ORIGIN}/dashboard?_rsc=1`,
          { method: "GET" },
          "solar",
          ORIGIN,
        ),
      ),
    ).toBe("solar");
  });

  it("preserva os headers e o resto do init", () => {
    const init = withTabSpace(
      "/api/x",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
      "solar",
      ORIGIN,
    );
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe("{}");
    expect(new Headers(init?.headers).get("content-type")).toBe(
      "application/json",
    );
  });

  it("copia os headers de um Request quando não há init", () => {
    const req = new Request(`${ORIGIN}/api/x`, { headers: { "X-Teste": "1" } });
    const init = withTabSpace(req, undefined, "solar", ORIGIN);
    expect(new Headers(init?.headers).get("x-teste")).toBe("1");
    expect(header(init)).toBe("solar");
  });

  it("nunca envia o espaço para outra origem", () => {
    const init = { method: "GET" };
    expect(
      withTabSpace("https://api.terceiro.com/x", init, "solar", ORIGIN),
    ).toBe(init);
    expect(
      withTabSpace(
        new URL("https://cdn.exemplo.com/a.js"),
        undefined,
        "solar",
        ORIGIN,
      ),
    ).toBeUndefined();
  });

  it("não sobrescreve um espaço já escolhido por quem chamou", () => {
    const init = { headers: { "x-leadforge-space": "marketing" } };
    expect(header(withTabSpace("/api/x", init, "solar", ORIGIN))).toBe(
      "marketing",
    );
  });
});

describe("readSpaceCookie", () => {
  it("lê o lf_space entre outros cookies; inválido ou ausente é null", () => {
    expect(readSpaceCookie("a=1; lf_space=solar; b=2")).toBe("solar");
    expect(readSpaceCookie("lf_space=invalido")).toBeNull();
    expect(readSpaceCookie("")).toBeNull();
  });
});

describe("writeSpaceCookie", () => {
  it("grava o lf_space com os atributos de setActiveSpace", () => {
    const doc = { cookie: "" };
    vi.stubGlobal("document", doc);
    writeSpaceCookie("solar");
    expect(doc.cookie).toBe(
      "lf_space=solar; path=/; max-age=31536000; samesite=lax",
    );
    vi.unstubAllGlobals();
  });
});
