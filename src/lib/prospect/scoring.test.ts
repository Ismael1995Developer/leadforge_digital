import { describe, expect, it } from "vitest";
import {
  REGRAS_PADRAO,
  SCORE_MAX,
  SCORE_MIN,
  avaliarRegra,
  calcularScore,
  resolverCampo,
  validarRegra,
} from "./scoring";
import type { EmpresaAvaliavel, RegraScore } from "./types";

/** Monta uma regra com id, para não repetir isso em cada caso. */
function regra(parcial: Omit<RegraScore, "id">, id = "r1"): RegraScore {
  return { id, ...parcial };
}

const REGRAS_COM_ID: RegraScore[] = REGRAS_PADRAO.map((r, i) =>
  regra(r, `padrao-${i}`),
);

describe("resolverCampo", () => {
  it("lê campo raso e campo aninhado de enrichment", () => {
    const empresa: EmpresaAvaliavel = {
      website: "https://x.com",
      enrichment: { hasSsl: true },
    };
    expect(resolverCampo(empresa, "website")).toBe("https://x.com");
    expect(resolverCampo(empresa, "enrichment.hasSsl")).toBe(true);
  });

  it("devolve undefined para caminho desconhecido em vez de lançar", () => {
    const empresa: EmpresaAvaliavel = { name: "ACME" };
    expect(resolverCampo(empresa, "naoExiste")).toBeUndefined();
    expect(resolverCampo(empresa, "a.b.c")).toBeUndefined();
    expect(resolverCampo(empresa, "")).toBeUndefined();
  });

  it("devolve undefined quando enrichment ainda não existe", () => {
    expect(
      resolverCampo({ name: "ACME" }, "enrichment.hasSsl"),
    ).toBeUndefined();
  });
});

describe("avaliarRegra — ausência de valor", () => {
  it("missing dispara para null, undefined e string vazia", () => {
    const r = regra({
      label: "sem site",
      field: "website",
      operator: "missing",
      points: 20,
    });
    expect(avaliarRegra({ website: null }, r)).toBe(true);
    expect(avaliarRegra({}, r)).toBe(true);
    expect(avaliarRegra({ website: "   " }, r)).toBe(true);
    expect(avaliarRegra({ website: "https://x.com" }, r)).toBe(false);
  });

  it("exists é o inverso exato de missing", () => {
    const r = regra({
      label: "tem site",
      field: "website",
      operator: "exists",
      points: 5,
    });
    expect(avaliarRegra({ website: "https://x.com" }, r)).toBe(true);
    expect(avaliarRegra({ website: "" }, r)).toBe(false);
  });

  it("campo ausente nunca satisfaz comparação numérica", () => {
    // Sem isso, uma empresa sem nota seria tratada como nota 0 e receberia
    // pontos de "nota baixa" indevidamente.
    const r = regra({
      label: "nota baixa",
      field: "rating",
      operator: "lt",
      value: "4",
      points: 10,
    });
    expect(avaliarRegra({ rating: null }, r)).toBe(false);
    expect(avaliarRegra({}, r)).toBe(false);
    expect(avaliarRegra({ rating: 3.2 }, r)).toBe(true);
  });
});

describe("avaliarRegra — coerção de tipos", () => {
  it("compara número com o value string da regra", () => {
    const r = regra({
      label: "nota baixa",
      field: "rating",
      operator: "lt",
      value: "4",
      points: 10,
    });
    expect(avaliarRegra({ rating: 3.9 }, r)).toBe(true);
    expect(avaliarRegra({ rating: 4 }, r)).toBe(false);
    expect(avaliarRegra({ rating: 4.1 }, r)).toBe(false);
  });

  it("compara booleano com value 'false' e 'true'", () => {
    const semSsl = regra({
      label: "sem ssl",
      field: "enrichment.hasSsl",
      operator: "eq",
      value: "false",
      points: 15,
    });
    expect(avaliarRegra({ enrichment: { hasSsl: false } }, semSsl)).toBe(true);
    expect(avaliarRegra({ enrichment: { hasSsl: true } }, semSsl)).toBe(false);
  });

  it("contains é case-insensitive", () => {
    const r = regra({
      label: "segmento",
      field: "category",
      operator: "contains",
      value: "restaurante",
      points: 5,
    });
    expect(avaliarRegra({ category: "Restaurante Italiano" }, r)).toBe(true);
    expect(avaliarRegra({ category: "Padaria" }, r)).toBe(false);
  });

  it("gte e lte incluem o limite", () => {
    const gte = regra({
      label: "g",
      field: "reviewCount",
      operator: "gte",
      value: "100",
      points: 1,
    });
    const lte = regra({
      label: "l",
      field: "reviewCount",
      operator: "lte",
      value: "100",
      points: 1,
    });
    expect(avaliarRegra({ reviewCount: 100 }, gte)).toBe(true);
    expect(avaliarRegra({ reviewCount: 100 }, lte)).toBe(true);
  });
});

describe("avaliarRegra — robustez", () => {
  it("operador desconhecido é inerte, não lança", () => {
    const r = {
      id: "x",
      label: "futuro",
      field: "website",
      operator: "regex" as never,
      value: ".*",
      points: 10,
    };
    expect(() => avaliarRegra({ website: "https://x.com" }, r)).not.toThrow();
    expect(avaliarRegra({ website: "https://x.com" }, r)).toBe(false);
  });

  it("comparação entre não-números não dispara", () => {
    const r = regra({
      label: "bobagem",
      field: "name",
      operator: "gt",
      value: "abc",
      points: 10,
    });
    expect(avaliarRegra({ name: "ACME" }, r)).toBe(false);
  });

  it("operador com valor obrigatório ausente não dispara", () => {
    const r = regra({
      label: "sem valor",
      field: "rating",
      operator: "lt",
      value: null,
      points: 10,
    });
    expect(avaliarRegra({ rating: 1 }, r)).toBe(false);
  });
});

describe("calcularScore", () => {
  it("empresa sem presença digital pontua alto e detalha as regras", () => {
    const empresa: EmpresaAvaliavel = {
      name: "Padaria São José",
      rating: 3.2,
      reviewCount: 18,
      enrichment: { hasSsl: false, hasMetaPixel: false },
    };
    const r = calcularScore(empresa, REGRAS_COM_ID);

    // sem site 20 + sem whatsapp 15 + nota<4 10 + sem ssl 15 + sem pixel 10
    // + sem instagram 10 = 80
    expect(r.bruto).toBe(80);
    expect(r.score).toBe(80);
    expect(r.aplicadas).toHaveLength(6);
    expect(r.aplicadas.map((a) => a.label)).toContain("Não possui site");
  });

  it("empresa bem estruturada pontua baixo", () => {
    const empresa: EmpresaAvaliavel = {
      name: "Clínica Bem Cuidar",
      website: "https://bemcuidar.com.br",
      whatsapp: "5554999999999",
      instagram: "https://instagram.com/bemcuidar",
      rating: 4.8,
      reviewCount: 320,
      enrichment: { hasSsl: true, hasMetaPixel: true },
    };
    const r = calcularScore(empresa, REGRAS_COM_ID);

    // Só "mais de 100 avaliações" dispara: -10, limitado a 0.
    expect(r.bruto).toBe(-10);
    expect(r.score).toBe(SCORE_MIN);
    expect(r.aplicadas).toHaveLength(1);
  });

  it("limita entre 0 e 100 mas preserva o bruto para diagnóstico", () => {
    const exageradas: RegraScore[] = [
      regra(
        { label: "a", field: "website", operator: "missing", points: 90 },
        "a",
      ),
      regra(
        { label: "b", field: "whatsapp", operator: "missing", points: 90 },
        "b",
      ),
    ];
    const r = calcularScore({}, exageradas);
    expect(r.bruto).toBe(180);
    expect(r.score).toBe(SCORE_MAX);
  });

  it("sem regras devolve o score base, não quebra", () => {
    const r = calcularScore({ name: "ACME" }, []);
    expect(r.score).toBe(0);
    expect(r.aplicadas).toEqual([]);
  });

  it("é determinístico: mesma entrada, mesmo resultado", () => {
    const empresa: EmpresaAvaliavel = { rating: 3.5, reviewCount: 4 };
    const a = calcularScore(empresa, REGRAS_COM_ID);
    const b = calcularScore(empresa, REGRAS_COM_ID);
    expect(a).toEqual(b);
  });

  it("não modifica a empresa nem as regras recebidas", () => {
    const empresa: EmpresaAvaliavel = { rating: 3.5 };
    const copiaEmpresa = structuredClone(empresa);
    const copiaRegras = structuredClone(REGRAS_COM_ID);
    calcularScore(empresa, REGRAS_COM_ID);
    expect(empresa).toEqual(copiaEmpresa);
    expect(REGRAS_COM_ID).toEqual(copiaRegras);
  });
});

describe("validarRegra", () => {
  it("aceita regra completa", () => {
    expect(
      validarRegra({
        field: "rating",
        operator: "lt",
        value: "4",
        points: 10,
      }),
    ).toEqual([]);
  });

  it("exige valor para operadores de comparação", () => {
    const erros = validarRegra({ field: "rating", operator: "lt", points: 10 });
    expect(erros.some((e) => e.includes("exige um valor"))).toBe(true);
  });

  it("não exige valor para exists/missing", () => {
    expect(
      validarRegra({ field: "website", operator: "missing", points: 20 }),
    ).toEqual([]);
  });

  it("rejeita pontuação zero, que não alteraria o score", () => {
    const erros = validarRegra({
      field: "website",
      operator: "missing",
      points: 0,
    });
    expect(erros.some((e) => e.includes("zero"))).toBe(true);
  });

  it("rejeita campo vazio", () => {
    const erros = validarRegra({
      field: "  ",
      operator: "missing",
      points: 10,
    });
    expect(erros).toContain("Campo é obrigatório.");
  });
});

describe("REGRAS_PADRAO", () => {
  it("todas as regras sugeridas são válidas", () => {
    for (const r of REGRAS_PADRAO) {
      expect(validarRegra(r), `regra inválida: ${r.label}`).toEqual([]);
    }
  });

  it("cobre os critérios citados na especificação do módulo", () => {
    const campos = REGRAS_PADRAO.map((r) => r.field);
    expect(campos).toContain("website");
    expect(campos).toContain("whatsapp");
    expect(campos).toContain("rating");
    expect(campos).toContain("enrichment.hasSsl");
    expect(campos).toContain("enrichment.hasMetaPixel");
    expect(campos).toContain("instagram");
    expect(campos).toContain("reviewCount");
  });
});
