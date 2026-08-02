/**
 * Testes do conector Google Places com `fetch` injetado — nenhuma chamada de
 * rede e nenhuma chave real. As fixtures reproduzem a forma documentada da
 * Places API (New).
 */

import { describe, expect, it, vi } from "vitest";
import {
  GooglePlacesConnector,
  MAX_POR_PAGINA,
  filtrarPorQualidade,
  mapearPlace,
  montarTextQuery,
} from "./google-places";
import type { EmpresaColetada } from "../types";

const PLACE_COMPLETO = {
  id: "ChIJ_exemplo_1",
  displayName: { text: "Padaria São José" },
  formattedAddress: "R. Sinimbu, 100 - Centro, Caxias do Sul - RS, 95020-000",
  addressComponents: [
    {
      longText: "Caxias do Sul",
      shortText: "Caxias do Sul",
      types: ["administrative_area_level_2"],
    },
    {
      longText: "Rio Grande do Sul",
      shortText: "RS",
      types: ["administrative_area_level_1"],
    },
    { longText: "95020-000", shortText: "95020-000", types: ["postal_code"] },
  ],
  location: { latitude: -29.1678, longitude: -51.1794 },
  primaryType: "bakery",
  rating: 3.2,
  userRatingCount: 18,
  nationalPhoneNumber: "(54) 3221-0000",
  websiteUri: "https://padariasaojose.com.br",
  regularOpeningHours: { openNow: true },
};

function respostaFake(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe("montarTextQuery", () => {
  it("combina termo e localidade", () => {
    expect(
      montarTextQuery({
        keyword: "padaria",
        city: "Caxias do Sul",
        state: "RS",
      }),
    ).toBe("padaria em Caxias do Sul - RS");
  });

  it("funciona só com termo", () => {
    expect(montarTextQuery({ keyword: "padaria" })).toBe("padaria");
  });

  it("funciona só com localidade", () => {
    expect(montarTextQuery({ city: "Caxias do Sul" })).toBe("Caxias do Sul");
  });

  it("ignora campos vazios ou só com espaços", () => {
    expect(montarTextQuery({ keyword: "  ", city: "Bento" })).toBe("Bento");
  });

  it("devolve string vazia quando não há nada útil", () => {
    expect(montarTextQuery({})).toBe("");
  });
});

describe("mapearPlace", () => {
  it("traduz todos os campos relevantes", () => {
    const e = mapearPlace(PLACE_COMPLETO)!;
    expect(e.externalId).toBe("ChIJ_exemplo_1");
    expect(e.name).toBe("Padaria São José");
    expect(e.city).toBe("Caxias do Sul");
    expect(e.state).toBe("RS"); // shortText, não o nome por extenso
    expect(e.zipCode).toBe("95020-000");
    expect(e.latitude).toBe(-29.1678);
    expect(e.rating).toBe(3.2);
    expect(e.reviewCount).toBe(18);
    expect(e.website).toBe("https://padariasaojose.com.br");
    expect(e.category).toBe("bakery");
  });

  it("descarta place sem id — não haveria como deduplicar", () => {
    expect(mapearPlace({ displayName: { text: "Sem id" } })).toBeNull();
  });

  it("descarta place sem nome", () => {
    expect(mapearPlace({ id: "abc" })).toBeNull();
  });

  it("usa null para campos ausentes em vez de undefined", () => {
    const e = mapearPlace({ id: "x", displayName: { text: "Mínima" } })!;
    expect(e.rating).toBeNull();
    expect(e.website).toBeNull();
    expect(e.city).toBeNull();
  });
});

describe("filtrarPorQualidade", () => {
  const empresas: EmpresaColetada[] = [
    { externalId: "1", name: "A", rating: 4.5, reviewCount: 200 },
    { externalId: "2", name: "B", rating: 3.1, reviewCount: 10 },
    { externalId: "3", name: "C", rating: null, reviewCount: null },
  ];

  it("aplica nota mínima", () => {
    const r = filtrarPorQualidade(empresas, { minRating: 4 });
    expect(r.map((e) => e.externalId)).toEqual(["1"]);
  });

  it("aplica quantidade mínima de avaliações", () => {
    const r = filtrarPorQualidade(empresas, { minReviewCount: 50 });
    expect(r.map((e) => e.externalId)).toEqual(["1"]);
  });

  it("descarta empresa sem nota quando há filtro de nota", () => {
    // Empresa sem nota não comprova atender o critério — não pode passar.
    const r = filtrarPorQualidade(empresas, { minRating: 1 });
    expect(r.map((e) => e.externalId)).not.toContain("3");
  });

  it("sem filtros devolve tudo", () => {
    expect(filtrarPorQualidade(empresas, {})).toHaveLength(3);
  });
});

describe("GooglePlacesConnector", () => {
  it("estaConfigurado reflete a presença da chave", () => {
    expect(new GooglePlacesConnector({ apiKey: "" }).estaConfigurado()).toBe(
      false,
    );
    expect(new GooglePlacesConnector({ apiKey: "k" }).estaConfigurado()).toBe(
      true,
    );
  });

  it("lança mensagem acionável quando falta a chave", async () => {
    const c = new GooglePlacesConnector({ apiKey: "" });
    await expect(c.buscar({ keyword: "padaria" })).rejects.toThrow(
      /GOOGLE_PLACES_API_KEY/,
    );
  });

  it("lança quando não há nenhum critério de busca", async () => {
    const c = new GooglePlacesConnector({ apiKey: "k", fetchImpl: vi.fn() });
    await expect(c.buscar({})).rejects.toThrow(/palavra-chave/);
  });

  it("envia chave e field mask nos headers exigidos pela API", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({ places: [] }),
    );
    const c = new GooglePlacesConnector({ apiKey: "minha-chave", fetchImpl });
    await c.buscar({ keyword: "padaria", city: "Caxias" });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe("minha-chave");
    // Field mask é obrigatório: sem ele a API rejeita a requisição.
    expect(headers["X-Goog-FieldMask"]).toContain("places.id");
    expect(headers["X-Goog-FieldMask"]).toContain("places.rating");
  });

  it("respeita o teto de 20 resultados por página da API", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({ places: [] }),
    );
    const c = new GooglePlacesConnector({ apiKey: "k", fetchImpl });
    await c.buscar({ keyword: "x", limite: 500 });

    const body = JSON.parse(
      (fetchImpl.mock.calls[0][1] as RequestInit).body as string,
    );
    expect(body.pageSize).toBe(MAX_POR_PAGINA);
  });

  it("repassa o pageToken quando paginando", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({ places: [] }),
    );
    const c = new GooglePlacesConnector({ apiKey: "k", fetchImpl });
    await c.buscar({ keyword: "x" }, "token-abc");

    const body = JSON.parse(
      (fetchImpl.mock.calls[0][1] as RequestInit).body as string,
    );
    expect(body.pageToken).toBe("token-abc");
  });

  it("mapeia a resposta e devolve o token da próxima página", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({ places: [PLACE_COMPLETO], nextPageToken: "prox" }),
    );
    const c = new GooglePlacesConnector({ apiKey: "k", fetchImpl });
    const r = await c.buscar({ keyword: "padaria" });

    expect(r.empresas).toHaveLength(1);
    expect(r.empresas[0].name).toBe("Padaria São José");
    expect(r.proximaPagina).toBe("prox");
    expect(r.chamadas).toBe(1);
  });

  it("aplica o filtro de qualidade sobre o retorno da API", async () => {
    // A Places API não aceita nota mínima como parâmetro; o filtro é nosso.
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({ places: [PLACE_COMPLETO] }),
    );
    const c = new GooglePlacesConnector({ apiKey: "k", fetchImpl });
    const r = await c.buscar({ keyword: "padaria", minRating: 4.5 });
    expect(r.empresas).toHaveLength(0);
  });

  it("erro HTTP vira mensagem acionável sem vazar a chave", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({ error: { message: "key=SEGREDO inválida" } }, false, 403),
    );
    const c = new GooglePlacesConnector({ apiKey: "SEGREDO", fetchImpl });

    await expect(c.buscar({ keyword: "x" })).rejects.toThrow(/403/);
    await expect(c.buscar({ keyword: "x" })).rejects.not.toThrow(/SEGREDO/);
  });

  it("resposta sem places não quebra", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => respostaFake({}));
    const c = new GooglePlacesConnector({ apiKey: "k", fetchImpl });
    const r = await c.buscar({ keyword: "x" });
    expect(r.empresas).toEqual([]);
    expect(r.proximaPagina).toBeNull();
  });
});
