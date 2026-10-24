import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  BR_STATES,
  BR_UF_CODES,
  isValidUf,
  fetchMunicipiosByUF,
  MunicipiosFetchError,
} from "./br-locations";

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("BR_STATES — lista das 27 UFs", () => {
  it("tem exatamente 27 estados", () => {
    expect(BR_STATES).toHaveLength(27);
    expect(BR_UF_CODES).toHaveLength(27);
  });

  it("nenhuma UF repetida", () => {
    const ufs = BR_STATES.map((s) => s.uf);
    expect(new Set(ufs).size).toBe(27);
  });

  it("toda UF tem 2 letras maiúsculas e nome não vazio", () => {
    for (const s of BR_STATES) {
      expect(s.uf).toMatch(/^[A-Z]{2}$/);
      expect(s.name.length).toBeGreaterThan(2);
    }
  });

  it("inclui os estados do exemplo (Rio Grande do Sul / RS)", () => {
    expect(BR_STATES).toContainEqual({ uf: "RS", name: "Rio Grande do Sul" });
  });
});

describe("isValidUf", () => {
  it("aceita UF real", () => {
    expect(isValidUf("RS")).toBe(true);
    expect(isValidUf("SP")).toBe(true);
  });

  it("rejeita UF inexistente ou lixo", () => {
    expect(isValidUf("XX")).toBe(false);
    expect(isValidUf("")).toBe(false);
    expect(isValidUf("<script>")).toBe(false);
  });
});

describe("fetchMunicipiosByUF — carregamento de municípios (IBGE)", () => {
  it("busca na URL certa e devolve ordenado por nome", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => [
        { id: 2, nome: "Porto Alegre" },
        { id: 1, nome: "Caxias do Sul" },
      ],
    });

    const result = await fetchMunicipiosByUF("RS");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://servicodados.ibge.gov.br/api/v1/localidades/estados/RS/municipios",
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(result.map((m) => m.nome)).toEqual([
      "Caxias do Sul",
      "Porto Alegre",
    ]);
  });

  it("cacheia por UF — segunda chamada pro mesmo estado não rebusca", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => [{ id: 1, nome: "Curitiba" }],
    });

    await fetchMunicipiosByUF("PR");
    await fetchMunicipiosByUF("PR");

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falha da API IBGE (status não-2xx) lança MunicipiosFetchError", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });

    await expect(fetchMunicipiosByUF("SC")).rejects.toBeInstanceOf(
      MunicipiosFetchError,
    );
  });

  it("falha de rede (fetch rejeita) também vira MunicipiosFetchError", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(fetchMunicipiosByUF("BA")).rejects.toBeInstanceOf(
      MunicipiosFetchError,
    );
  });
});
