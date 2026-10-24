import { describe, expect, it } from "vitest";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";
import { providerRegistry } from "@backend/lib/provedores/registry";
import { makeFixtureProviders } from "@backend/lib/provedores/testing/fakes";
import {
  PRODUTOS,
  buildHomeItems,
  getProduto,
  plansOf,
  produtoPath,
  produtosDaHome,
  validateProdutos,
  type ProdutoConfig,
} from "./produtos";

/** Nomes de fornecedor que o cliente nunca pode ver (registry + conhecidos). */
function forbiddenTerms(): string[] {
  const fixtures = makeFixtureProviders().registry.list();
  return [...providerRegistry.list(), ...fixtures].flatMap((def) => [
    def.displayName,
    def.key.replace(/_/g, " "),
    def.key,
  ]);
}
const KNOWN = ["bolten", "postiz", "umami"];

function produto(over: Partial<ProdutoConfig> = {}): ProdutoConfig {
  return {
    slug: "leadforge-crm",
    name: "LeadForge CRM",
    tagline: "Organize seus contatos e vendas.",
    updatedAt: "2026-10-15",
    seo: {
      title: "LeadForge CRM para pequenas empresas",
      description: "CRM simples para organizar contatos e vendas.",
      keywords: ["crm", "vendas"],
    },
    hero: {
      badge: "Teste grátis",
      headline: "Venda mais com um CRM simples",
      subheadline: "Todos os seus contatos num só lugar.",
    },
    benefits: [{ title: "Funil visual", text: "Veja cada negócio no funil." }],
    faq: [
      { question: "Como funciona?", answer: "Você cria a conta e começa." },
    ],
    planSlugs: ["crm-start", "crm-pro"],
    home: { order: 1, summary: "CRM para vender mais." },
    ...over,
  };
}

function pkg(
  slug: string,
  price: number | null,
  over: Partial<PublicSitePackageDTO> = {},
): PublicSitePackageDTO {
  return {
    id: slug,
    category: "WHATSAPP_IA",
    placements: [],
    name: slug,
    slug,
    shortDescription: null,
    commercialDescription: null,
    price,
    pricePeriod: "MONTHLY",
    pricePerUser: null,
    minUsers: null,
    priceNote: null,
    badge: null,
    highlighted: false,
    ctaLabel: "Começar",
    ctaType: "TRIAL",
    destinationUrl: null,
    trialDays: 7,
    benefits: [],
    tools: [],
    composition: [],
    additionalText: null,
    ...over,
  } as PublicSitePackageDTO;
}

describe("catálogo de produtos real", () => {
  it("é consistente e não menciona nenhum fornecedor", () => {
    expect(validateProdutos(PRODUTOS, [...forbiddenTerms(), ...KNOWN])).toEqual(
      [],
    );
  });
});

describe("validateProdutos", () => {
  it("aceita um produto válido", () => {
    expect(validateProdutos([produto()], KNOWN)).toEqual([]);
  });

  it("recusa slug inválido, duplicado, data ruim, sem planos e plano repetido", () => {
    const problems = validateProdutos([
      produto({ slug: "Slug Ruim" }),
      produto({ slug: "ok" }),
      produto({ slug: "ok", updatedAt: "15/10/2026", planSlugs: [] }),
      produto({ slug: "dup", planSlugs: ["a", "a"] }),
    ]).join("\n");
    expect(problems).toContain("slug inválido");
    expect(problems).toContain("slug duplicado");
    expect(problems).toContain("updatedAt inválido");
    expect(problems).toContain("sem planos");
    expect(problems).toContain("plano repetido");
  });

  it("recusa o nome do fornecedor em QUALQUER texto visível (nome, SEO, hero, benefícios, FAQ, home)", () => {
    const leaks: Partial<ProdutoConfig>[] = [
      { name: "CRM Bolten" },
      { tagline: "Powered by Postiz" },
      { seo: { title: "x", description: "Feito com Umami" } },
      { hero: { headline: "Powered by Google Business", subheadline: "y" } },
      { benefits: [{ title: "Via Bolten", text: "t" }] },
      { faq: [{ question: "É o Bolten?", answer: "a" }] },
      { home: { order: 1, summary: "Integrado ao Postiz" } },
    ];
    const terms = [...forbiddenTerms(), ...KNOWN];
    for (const leak of leaks) {
      expect(validateProdutos([produto(leak)], terms).join("\n")).toContain(
        "fornecedor",
      );
    }
  });

  it("a checagem ignora maiúsculas e minúsculas", () => {
    expect(
      validateProdutos([produto({ tagline: "BOLTEN inside" })], KNOWN),
    ).not.toEqual([]);
  });
});

describe("home e planos", () => {
  const catalog = [
    produto(),
    produto({
      slug: "segundo",
      name: "Segundo",
      planSlugs: ["seg"],
      home: { order: 0, summary: "S", featured: true },
    }),
    produto({
      slug: "sem-home",
      name: "Sem home",
      planSlugs: ["x"],
      home: undefined,
    }),
  ];

  it("só entram na home os produtos com `home`, na ordem definida", () => {
    expect(produtosDaHome(catalog).map((p) => p.slug)).toEqual([
      "segundo",
      "leadforge-crm",
    ]);
  });

  it("preço e período vêm do SitePackage: o menor preço entre os planos ATIVOS", () => {
    const items = buildHomeItems(catalog, [
      pkg("crm-pro", 197),
      pkg("crm-start", 99, { pricePeriod: "YEARLY" }),
      pkg("seg", null),
    ]);
    expect(items.find((i) => i.slug === "leadforge-crm")).toMatchObject({
      priceFrom: 99,
      pricePeriod: "YEARLY",
      path: "/produtos/leadforge-crm",
      featured: false,
    });
    // Sem preço no pacote: o card não inventa valor.
    expect(items.find((i) => i.slug === "segundo")).toMatchObject({
      priceFrom: null,
      pricePeriod: null,
      featured: true,
    });
  });

  it("plano inativo/ausente some e a ordem é a de planSlugs", () => {
    const p = produto();
    expect(
      plansOf(p, [pkg("crm-pro", 197), pkg("crm-start", 99)]).map(
        (x) => x.slug,
      ),
    ).toEqual(["crm-start", "crm-pro"]);
    expect(plansOf(p, [pkg("crm-pro", 197)]).map((x) => x.slug)).toEqual([
      "crm-pro",
    ]);
    expect(plansOf(p, [])).toEqual([]);
  });

  it("nenhum valor comercial vive na configuração", () => {
    const keys = Object.keys(produto()).concat(
      Object.keys(produto().hero),
      Object.keys(produto().home!),
    );
    for (const forbidden of [
      "price",
      "preco",
      "trialDays",
      "ctaType",
      "ctaLabel",
      "checkoutUrl",
      "provider",
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it("getProduto e produtoPath", () => {
    expect(getProduto("leadforge-crm", catalog)?.name).toBe("LeadForge CRM");
    expect(getProduto("nao-existe", catalog)).toBeNull();
    expect(produtoPath("abc")).toBe("/produtos/abc");
  });
});
