import { describe, expect, it } from "vitest";
import { lookupCep } from "./cep";

type Route = { status: number; body?: unknown } | "erro_de_rede";

function fakeFetch(routes: Record<string, Route>) {
  const calls: string[] = [];
  const fn = async (url: string) => {
    calls.push(url);
    const host = url.includes("viacep") ? "viacep" : "brasilapi";
    const route = routes[host];
    if (!route || route === "erro_de_rede") throw new Error("rede");
    return {
      ok: route.status >= 200 && route.status < 300,
      status: route.status,
      json: async () => route.body,
    };
  };
  return { fn, calls };
}

describe("CEP: ViaCEP e BrasilAPI (Feature-036)", () => {
  it("ViaCEP responde: preenche rua, bairro, cidade e UF", async () => {
    const { fn, calls } = fakeFetch({
      viacep: {
        status: 200,
        body: {
          logradouro: "Rua A",
          bairro: "Centro",
          localidade: "Caxias do Sul",
          uf: "RS",
        },
      },
    });
    expect(await lookupCep("95080-330", { fetchFn: fn })).toEqual({
      status: "ok",
      address: {
        address: "Rua A",
        neighborhood: "Centro",
        city: "Caxias do Sul",
        state: "RS",
      },
    });
    expect(calls).toHaveLength(1);
  });

  it("ViaCEP fora do ar: cai na BrasilAPI", async () => {
    const { fn, calls } = fakeFetch({
      viacep: "erro_de_rede",
      brasilapi: {
        status: 200,
        body: {
          street: "Av. B",
          neighborhood: "Bairro",
          city: "Porto Alegre",
          state: "RS",
        },
      },
    });
    const out = await lookupCep("90000000", { fetchFn: fn });
    expect(out).toMatchObject({
      status: "ok",
      address: { city: "Porto Alegre" },
    });
    expect(calls[1]).toContain("brasilapi.com.br/api/cep/v1/90000000");
  });

  it("CEP que não existe: not_found (não é falha de rede)", async () => {
    const { fn } = fakeFetch({
      viacep: { status: 200, body: { erro: true } },
      brasilapi: { status: 404 },
    });
    expect(await lookupCep("99999999", { fetchFn: fn })).toEqual({
      status: "not_found",
    });
  });

  it("os dois fora: unavailable, e a tela deixa preencher à mão", async () => {
    const { fn } = fakeFetch({
      viacep: "erro_de_rede",
      brasilapi: { status: 500 },
    });
    expect(await lookupCep("95080330", { fetchFn: fn })).toEqual({
      status: "unavailable",
    });
  });

  it("CEP incompleto nem consulta", async () => {
    const { fn, calls } = fakeFetch({});
    expect(await lookupCep("9508", { fetchFn: fn })).toEqual({
      status: "not_found",
    });
    expect(calls).toHaveLength(0);
  });
});
