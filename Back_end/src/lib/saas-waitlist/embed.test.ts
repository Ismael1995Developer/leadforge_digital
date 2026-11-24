import { describe, expect, it } from "vitest";
import { frameAncestorsPolicy, getEmbedOrigins } from "./embed";

describe("frame-ancestors da página de embed", () => {
  it("sem origens, só o próprio site", () => {
    expect(frameAncestorsPolicy([])).toBe("frame-ancestors 'self'");
  });
  it("com origens, o site e só elas (normalizadas, sem repetição)", () => {
    expect(
      frameAncestorsPolicy([
        "https://a.com.br",
        "https://A.com.br/",
        "https://b.com.br",
      ]),
    ).toBe("frame-ancestors 'self' https://a.com.br https://b.com.br");
  });
  it("descarta origem insegura (http, caminho, curinga, injeção de diretiva)", () => {
    expect(
      frameAncestorsPolicy([
        "http://a.com",
        "https://a.com/x",
        "https://*.a.com",
        "https://ok.com; script-src *",
      ]),
    ).toBe("frame-ancestors 'self'");
  });
});

describe("origens da lista", () => {
  const db = (row: unknown) =>
    ({
      saasWaitlist: { findFirst: async () => row },
    }) as never;
  it("lista aberta devolve as origens; inexistente ou slug inválido, vazio", async () => {
    expect(
      await getEmbedOrigins(
        db({ embedOrigins: ["https://a.com"] }),
        "novidade",
      ),
    ).toEqual(["https://a.com"]);
    expect(await getEmbedOrigins(db(null), "novidade")).toEqual([]);
    expect(await getEmbedOrigins(db({ embedOrigins: ["x"] }), "../x")).toEqual(
      [],
    );
  });
});
