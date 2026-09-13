import { describe, it, expect } from "vitest";
import {
  appendScrapeResultsSchema,
  createScrapeJobSchema,
  failScrapeJobSchema,
  importScrapeCompaniesSchema,
  scrapeMetricsSchema,
} from "./validation";

describe("createScrapeJobSchema", () => {
  it("aceita o mínimo — keyword e city — e aplica os defaults", () => {
    const parsed = createScrapeJobSchema.parse({
      keyword: "pizzaria",
      city: "Recife",
    });
    expect(parsed.maxResults).toBe(60);
    expect(parsed.skipEmails).toBe(false);
    expect(parsed.timeoutSeconds).toBe(900);
    expect(parsed.searchId).toBeUndefined();
  });

  it("rejeita keyword/city ausentes ou curtos demais", () => {
    expect(() => createScrapeJobSchema.parse({ city: "Recife" })).toThrow();
    expect(() =>
      createScrapeJobSchema.parse({ keyword: "p", city: "Recife" }),
    ).toThrow();
  });

  it("rejeita maxResults fora do teto (1-200)", () => {
    expect(() =>
      createScrapeJobSchema.parse({
        keyword: "pizzaria",
        city: "Recife",
        maxResults: 0,
      }),
    ).toThrow();
    expect(() =>
      createScrapeJobSchema.parse({
        keyword: "pizzaria",
        city: "Recife",
        maxResults: 201,
      }),
    ).toThrow();
  });

  it("pesquisa antiga (só keyword+city, sem state — formulário de antes do seletor) continua funcionando", () => {
    const parsed = createScrapeJobSchema.parse({
      keyword: "pizzaria",
      city: "Recife",
    });
    expect(parsed.city).toBe("Recife");
    expect(parsed.state).toBeUndefined();
  });

  it("aceita UF válida e devolve em maiúsculas", () => {
    const parsed = createScrapeJobSchema.parse({
      keyword: "pizzaria",
      city: "Caxias do Sul",
      state: "RS",
    });
    expect(parsed.state).toBe("RS");
  });

  it("UF inválida degrada pra ausente em vez de rejeitar a busca inteira", () => {
    const parsed = createScrapeJobSchema.parse({
      keyword: "pizzaria",
      city: "Caxias do Sul",
      state: "XX",
    });
    expect(parsed.state).toBeUndefined();
  });

  it("cidade rejeita < e > (sem HTML)", () => {
    expect(() =>
      createScrapeJobSchema.parse({
        keyword: "pizzaria",
        city: "<script>alert(1)</script>",
      }),
    ).toThrow();
  });

  it("trata string vazia e null em campo opcional como ausente", () => {
    const parsed = createScrapeJobSchema.parse({
      keyword: "pizzaria",
      city: "Recife",
      state: "",
      segment: null,
    });
    expect(parsed.state).toBeUndefined();
    expect(parsed.segment).toBeUndefined();
  });
});

describe("appendScrapeResultsSchema — payload que o worker Python devolve", () => {
  const base = { externalId: "place_1", name: "Empresa Teste" };

  it("aceita o mínimo — externalId e name", () => {
    const parsed = appendScrapeResultsSchema.parse({ empresas: [base] });
    expect(parsed.empresas).toHaveLength(1);
    expect(parsed.empresas[0].emails).toEqual([]);
  });

  it("rejeita lista vazia de empresas", () => {
    expect(() => appendScrapeResultsSchema.parse({ empresas: [] })).toThrow();
  });

  it(
    "trata `null` em campo opcional como ausente — regressão do bug real: o " +
      "worker Python serializa dict ausente como JSON null, não string vazia " +
      "nem omite a chave, e isso já quebrou em produção antes desta correção",
    () => {
      const parsed = appendScrapeResultsSchema.parse({
        empresas: [
          {
            ...base,
            address: null,
            phone: null,
            website: null,
            city: null,
            state: null,
            zipCode: null,
            cnpj: null,
            category: null,
            legalName: null,
            tradeName: null,
            instagram: null,
            facebook: null,
            linkedin: null,
            email: null,
            latitude: null,
            longitude: null,
            rating: null,
            reviewCount: null,
          },
        ],
      });
      const empresa = parsed.empresas[0];
      expect(empresa.address).toBeUndefined();
      expect(empresa.phone).toBeUndefined();
      expect(empresa.website).toBeUndefined();
      expect(empresa.email).toBeUndefined();
      expect(empresa.latitude).toBeUndefined();
      expect(empresa.longitude).toBeUndefined();
      expect(empresa.rating).toBeUndefined();
      expect(empresa.reviewCount).toBeUndefined();
    },
  );

  it(
    "null em rating/reviewCount NUNCA vira 0 — Number(null) === 0 seria um " +
      "valor válido e errado, não um erro óbvio como string vazia daria",
    () => {
      const parsed = appendScrapeResultsSchema.parse({
        empresas: [{ ...base, rating: null, reviewCount: null }],
      });
      expect(parsed.empresas[0].rating).not.toBe(0);
      expect(parsed.empresas[0].rating).toBeUndefined();
      expect(parsed.empresas[0].reviewCount).toBeUndefined();
    },
  );

  it("aceita rating/reviewCount numéricos válidos", () => {
    const parsed = appendScrapeResultsSchema.parse({
      empresas: [{ ...base, rating: 4.5, reviewCount: 120 }],
    });
    expect(parsed.empresas[0].rating).toBe(4.5);
    expect(parsed.empresas[0].reviewCount).toBe(120);
  });

  it("descarta e-mails malformados da lista `emails` em vez de rejeitar o lote inteiro", () => {
    const parsed = appendScrapeResultsSchema.parse({
      empresas: [
        {
          ...base,
          emails: ["valido@empresa.com", "nao-e-email", "outro@empresa.com"],
        },
      ],
    });
    expect(parsed.empresas[0].emails).toEqual([
      "valido@empresa.com",
      "outro@empresa.com",
    ]);
  });

  it("e-mail principal malformado vira undefined em vez de rejeitar o lote (via .catch)", () => {
    const parsed = appendScrapeResultsSchema.parse({
      empresas: [{ ...base, email: "nao-e-email" }],
    });
    expect(parsed.empresas[0].email).toBeUndefined();
  });

  it("aceita evidência de campo verificado e rejeita fonte desconhecida", () => {
    const parsed = appendScrapeResultsSchema.parse({
      empresas: [
        {
          ...base,
          checked: { website: "GOOGLE_MAPS", instagram: "WEBSITE" },
        },
      ],
    });
    expect(parsed.empresas[0].checked).toEqual({
      website: "GOOGLE_MAPS",
      instagram: "WEBSITE",
    });

    expect(() =>
      appendScrapeResultsSchema.parse({
        empresas: [{ ...base, checked: { instagram: "MODELO_INVENTADO" } }],
      }),
    ).toThrow();
  });

  it("rejeita empresa sem externalId ou sem name", () => {
    expect(() =>
      appendScrapeResultsSchema.parse({
        empresas: [{ name: "Só nome" }],
      }),
    ).toThrow();
    expect(() =>
      appendScrapeResultsSchema.parse({
        empresas: [{ externalId: "place_1" }],
      }),
    ).toThrow();
  });

  it("rejeita latitude/longitude fora do intervalo geográfico válido", () => {
    expect(() =>
      appendScrapeResultsSchema.parse({
        empresas: [{ ...base, latitude: 200 }],
      }),
    ).toThrow();
    expect(() =>
      appendScrapeResultsSchema.parse({
        empresas: [{ ...base, longitude: -200 }],
      }),
    ).toThrow();
  });
});

describe("failScrapeJobSchema / importScrapeCompaniesSchema", () => {
  it("failScrapeJobSchema exige mensagem não vazia", () => {
    expect(() => failScrapeJobSchema.parse({ message: "" })).toThrow();
    expect(failScrapeJobSchema.parse({ message: "erro real" }).message).toBe(
      "erro real",
    );
  });

  it("importScrapeCompaniesSchema exige ao menos um id", () => {
    expect(() =>
      importScrapeCompaniesSchema.parse({ companyIds: [] }),
    ).toThrow();
    expect(
      importScrapeCompaniesSchema.parse({ companyIds: ["id1", "id2"] })
        .companyIds,
    ).toEqual(["id1", "id2"]);
  });
});

describe("scrapeMetricsSchema", () => {
  const validMetrics = {
    requested: 10,
    discoveredCount: 18,
    processedCount: 15,
    validCount: 10,
    skippedCount: 2,
    failedCount: 3,
    duplicateCount: 1,
    persistedCount: 10,
    createdCount: 8,
    mergedCount: 2,
    terminationReason: "TARGET_REACHED",
    elapsedSeconds: 42.5,
  };

  it("aceita métricas completas produzidas pelo worker", () => {
    expect(scrapeMetricsSchema.parse(validMetrics)).toEqual(validMetrics);
  });

  it("rejeita contadores negativos e motivo desconhecido", () => {
    expect(() =>
      scrapeMetricsSchema.parse({ ...validMetrics, failedCount: -1 }),
    ).toThrow();
    expect(() =>
      scrapeMetricsSchema.parse({
        ...validMetrics,
        terminationReason: "DESCONHECIDO",
      }),
    ).toThrow();
  });
});
