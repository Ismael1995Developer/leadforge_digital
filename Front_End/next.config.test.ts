import { describe, expect, it } from "vitest";
import { desviosParaNest } from "./next.config";

describe("desviosParaNest", () => {
  it("sem variáveis, nada é desviado (comportamento de hoje)", () => {
    expect(desviosParaNest({})).toEqual([]);
    expect(desviosParaNest({ API_NEST_URL: "http://api:4000" })).toEqual([]);
  });

  it("cada prefixo vira o caminho exato e os subcaminhos", () => {
    expect(
      desviosParaNest({
        API_NEST_URL: "http://api:4000/",
        API_NEST_PREFIXOS: " /api/painel/notificacoes/ ",
      }),
    ).toEqual([
      {
        source: "/api/painel/notificacoes",
        destination: "http://api:4000/api/painel/notificacoes",
      },
      {
        source: "/api/painel/notificacoes/:caminho*",
        destination: "http://api:4000/api/painel/notificacoes/:caminho*",
      },
    ]);
  });

  it("vários prefixos, separados por vírgula", () => {
    const r = desviosParaNest({
      API_NEST_URL: "http://api:4000",
      API_NEST_PREFIXOS:
        "/api/painel/notificacoes,/api/painel/checklist-templates",
    });
    expect(r).toHaveLength(4);
  });

  it("configuração perigosa falha o build", () => {
    const comUrl = (p: string) => () =>
      desviosParaNest({
        API_NEST_URL: "http://api:4000",
        API_NEST_PREFIXOS: p,
      });
    expect(comUrl("/api/auth")).toThrow(/login/);
    expect(comUrl("/api/auth/callback")).toThrow(/login/);
    expect(comUrl("/dashboard")).toThrow(/inválido/);
    expect(comUrl("/api")).toThrow(/inválido/);
    expect(comUrl("/api/painel/../auth")).toThrow(/inválido/);
    expect(() =>
      desviosParaNest({ API_NEST_PREFIXOS: "/api/painel/notificacoes" }),
    ).toThrow(/sem API_NEST_URL/);
    expect(() =>
      desviosParaNest({
        API_NEST_URL: "ftp://api",
        API_NEST_PREFIXOS: "/api/painel/notificacoes",
      }),
    ).toThrow(/http/);
  });
});
