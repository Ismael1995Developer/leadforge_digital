import { describe, expect, it } from "vitest";
import { applyOfferPatch, describeOfferChanges } from "./offer-patch";
import { SaasCatalogError, parseOfferSnapshot } from "./publication";

const crm = (openDeals: number) => ({
  key: "flow.crm",
  features: ["deal"],
  write: true,
  limits: { openDeals },
});

function base(over: Record<string, unknown> = {}) {
  return parseOfferSnapshot({
    packages: { free: [crm(10)], plus: [crm(100)], premium: [crm(1000)] },
    promotion: { durationDays: 90, modules: [crm(1000)] },
    pricing: {
      stage: "internal_test",
      currency: "BRL",
      packages: {
        plus: { monthlyCents: 4900, yearlyCents: 49000 },
        premium: { monthlyCents: 9900 },
      },
    },
    ...over,
  });
}

describe("applyOfferPatch — preço", () => {
  it("troca o preço mensal e mantém o anual e o resto", () => {
    const out = applyOfferPatch(base(), {
      pricing: { plus: { monthlyCents: 5900 } },
    });
    expect(out.pricing?.packages.plus).toEqual({
      monthlyCents: 5900,
      yearlyCents: 49000,
    });
    expect(out.pricing?.packages.premium).toEqual({ monthlyCents: 9900 });
  });

  it("yearlyCents null remove o anual; valor novo substitui", () => {
    expect(
      applyOfferPatch(base(), {
        pricing: { plus: { monthlyCents: 4900, yearlyCents: null } },
      }).pricing?.packages.plus,
    ).toEqual({ monthlyCents: 4900 });
    expect(
      applyOfferPatch(base(), {
        pricing: { premium: { monthlyCents: 9900, yearlyCents: 99000 } },
      }).pricing?.packages.premium,
    ).toEqual({ monthlyCents: 9900, yearlyCents: 99000 });
  });

  it("o resultado é sempre internal_test, nunca approved", () => {
    const out = applyOfferPatch(base(), {
      pricing: { plus: { monthlyCents: 5000 } },
    });
    expect(out.pricing?.stage).toBe("internal_test");
  });

  it("recusa editar preço de versão com preço aprovado (D6)", () => {
    const approved = base({
      pricing: {
        stage: "approved",
        currency: "BRL",
        packages: { plus: { monthlyCents: 4900 } },
      },
    });
    expect(() =>
      applyOfferPatch(approved, { pricing: { plus: { monthlyCents: 1 } } }),
    ).toThrowError(expect.objectContaining({ code: "PRICING_INVALID" }));
  });

  it("recusa centavos inválidos: zero, fracionado, negativo e acima do teto", () => {
    for (const monthlyCents of [0, 49.9, -100, 10_000_001, Number.NaN]) {
      expect(() =>
        applyOfferPatch(base(), { pricing: { plus: { monthlyCents } } }),
      ).toThrowError(SaasCatalogError);
    }
  });

  it("cria preço quando a versão de origem não tinha", () => {
    const sem = parseOfferSnapshot({
      packages: { free: [crm(10)], plus: [crm(100)], premium: [crm(1000)] },
      promotion: null,
    });
    const out = applyOfferPatch(sem, {
      pricing: { plus: { monthlyCents: 3000 } },
    });
    expect(out.pricing).toEqual({
      stage: "internal_test",
      currency: "BRL",
      packages: { plus: { monthlyCents: 3000 } },
    });
  });
});

describe("applyOfferPatch — limites", () => {
  it("altera a cota de um módulo e métrica existentes, só naquele pacote", () => {
    const out = applyOfferPatch(base(), {
      limits: { plus: { "flow.crm": { openDeals: 250 } } },
    });
    expect(out.packages.plus[0]!.limits.openDeals).toBe(250);
    expect(out.packages.free[0]!.limits.openDeals).toBe(10);
    expect(out.packages.premium[0]!.limits.openDeals).toBe(1000);
  });

  it("não inventa módulo, métrica nem pacote", () => {
    expect(() =>
      applyOfferPatch(base(), { limits: { plus: { "flow.novo": { a: 1 } } } }),
    ).toThrowError(expect.objectContaining({ code: "SNAPSHOT_INVALID" }));
    expect(() =>
      applyOfferPatch(base(), {
        limits: { plus: { "flow.crm": { metricaNova: 1 } } },
      }),
    ).toThrowError(expect.objectContaining({ code: "SNAPSHOT_INVALID" }));
    expect(() =>
      applyOfferPatch(base(), {
        limits: {
          gold: { "flow.crm": { openDeals: 1 } },
        } as never,
      }),
    ).toThrow();
  });

  it("recusa cota negativa ou fracionada e chave perigosa", () => {
    for (const amount of [-1, 1.5, Number.POSITIVE_INFINITY]) {
      expect(() =>
        applyOfferPatch(base(), {
          limits: { plus: { "flow.crm": { openDeals: amount } } },
        }),
      ).toThrowError(SaasCatalogError);
    }
    expect(() =>
      applyOfferPatch(base(), {
        limits: JSON.parse('{"plus":{"flow.crm":{"__proto__":1}}}'),
      }),
    ).toThrowError(expect.objectContaining({ code: "SNAPSHOT_INVALID" }));
  });
});

describe("applyOfferPatch — isolamento", () => {
  it("não altera o snapshot de origem (a versão antiga é congelada)", () => {
    const original = base();
    const copia = JSON.stringify(original);
    applyOfferPatch(original, {
      pricing: { plus: { monthlyCents: 1234 } },
      limits: { free: { "flow.crm": { openDeals: 99 } } },
    });
    expect(JSON.stringify(original)).toBe(copia);
  });
});

describe("describeOfferChanges", () => {
  it("lista só o que mudou, com antes e depois", () => {
    const before = base();
    const after = applyOfferPatch(before, {
      pricing: { plus: { monthlyCents: 5900 } },
      limits: { plus: { "flow.crm": { openDeals: 250 } } },
    });
    expect(describeOfferChanges(before, after)).toEqual([
      "plus.mensal: 4900 → 5900",
      "plus.flow.crm.openDeals: 100 → 250",
    ]);
    expect(describeOfferChanges(before, before)).toEqual([]);
  });
});

describe("applyOfferPatch — itens (módulos)", () => {
  const wa = (messages: number) => ({
    key: "flow.whatsapp",
    features: ["inbox"],
    write: true,
    limits: { messages },
  });
  const withWhatsapp = () =>
    base({
      packages: {
        free: [crm(10)],
        plus: [crm(100)],
        premium: [crm(1000), wa(5000)],
      },
    });

  it("inclui um módulo que já existe em outro pacote, copiando a definição", () => {
    const out = applyOfferPatch(withWhatsapp(), {
      modules: { plus: { add: ["flow.whatsapp"] } },
    });
    expect(out.packages.plus.map((m) => m.key)).toEqual([
      "flow.crm",
      "flow.whatsapp",
    ]);
    expect(out.packages.plus[1].limits).toEqual({ messages: 5000 });
    // não mexe nos outros pacotes
    expect(out.packages.free.map((m) => m.key)).toEqual(["flow.crm"]);
  });

  it("a cota do módulo incluído pode ser ajustada na mesma alteração", () => {
    const out = applyOfferPatch(withWhatsapp(), {
      modules: { plus: { add: ["flow.whatsapp"] } },
      limits: { plus: { "flow.whatsapp": { messages: 800 } } },
    });
    expect(out.packages.plus[1].limits).toEqual({ messages: 800 });
    expect(out.packages.premium[1].limits).toEqual({ messages: 5000 });
  });

  it("exclui um módulo do pacote", () => {
    const out = applyOfferPatch(withWhatsapp(), {
      modules: { premium: { remove: ["flow.whatsapp"] } },
    });
    expect(out.packages.premium.map((m) => m.key)).toEqual(["flow.crm"]);
  });

  it("recusa módulo inexistente, repetido ou ausente do pacote", () => {
    const snap = withWhatsapp();
    expect(() =>
      applyOfferPatch(snap, { modules: { plus: { add: ["flow.inventado"] } } }),
    ).toThrow(SaasCatalogError);
    expect(() =>
      applyOfferPatch(snap, { modules: { plus: { add: ["flow.crm"] } } }),
    ).toThrow(/já está/);
    expect(() =>
      applyOfferPatch(snap, {
        modules: { plus: { remove: ["flow.whatsapp"] } },
      }),
    ).toThrow(/não está/);
  });

  it("não deixa o Free sem módulo nenhum", () => {
    expect(() =>
      applyOfferPatch(withWhatsapp(), {
        modules: { free: { remove: ["flow.crm"] } },
      }),
    ).toThrow(SaasCatalogError);
  });

  it("não altera o snapshot de origem e a trilha lista +/-", () => {
    const before = withWhatsapp();
    const frozen = JSON.stringify(before);
    const after = applyOfferPatch(before, {
      modules: { plus: { add: ["flow.whatsapp"] } },
    });
    expect(JSON.stringify(before)).toBe(frozen);
    expect(describeOfferChanges(before, after)).toContain(
      "plus: +flow.whatsapp",
    );
    expect(
      describeOfferChanges(
        after,
        applyOfferPatch(after, {
          modules: { plus: { remove: ["flow.whatsapp"] } },
        }),
      ),
    ).toContain("plus: -flow.whatsapp");
  });
});

describe("applyOfferPatch — etapa comercial (022.2)", () => {
  it("approved exige Plus e Premium com valor mensal", () => {
    const so = parseOfferSnapshot({
      packages: { free: [crm(10)], plus: [crm(100)], premium: [crm(1000)] },
      promotion: null,
      pricing: {
        stage: "internal_test",
        currency: "BRL",
        packages: { plus: { monthlyCents: 4900 } },
      },
    });
    expect(() => applyOfferPatch(so, {}, { stage: "approved" })).toThrowError(
      expect.objectContaining({ code: "PRICING_INVALID" }),
    );
    const ok = applyOfferPatch(
      so,
      { pricing: { premium: { monthlyCents: 9900 } } },
      { stage: "approved" },
    );
    expect(ok.pricing?.stage).toBe("approved");
  });

  it("aprovado só gera outra aprovada: preço exige a etapa e não volta para teste", () => {
    const aprovada = base({
      pricing: {
        stage: "approved",
        currency: "BRL",
        packages: {
          plus: { monthlyCents: 4900 },
          premium: { monthlyCents: 9900 },
        },
      },
    });
    expect(() =>
      applyOfferPatch(aprovada, { pricing: { plus: { monthlyCents: 1 } } }),
    ).toThrowError(expect.objectContaining({ code: "PRICING_INVALID" }));
    expect(() =>
      applyOfferPatch(aprovada, {}, { stage: "internal_test" }),
    ).toThrowError(expect.objectContaining({ code: "PRICING_INVALID" }));
    const nova = applyOfferPatch(
      aprovada,
      { pricing: { plus: { monthlyCents: 5900 } } },
      { stage: "approved" },
    );
    expect(nova.pricing?.stage).toBe("approved");
    expect(nova.pricing?.packages.plus?.monthlyCents).toBe(5900);
    // só cotas: a etapa aprovada é mantida
    expect(
      applyOfferPatch(aprovada, {
        limits: { plus: { "flow.crm": { openDeals: 150 } } },
      }).pricing?.stage,
    ).toBe("approved");
  });

  it("o resumo cita a mudança de etapa", () => {
    const antes = base();
    const depois = applyOfferPatch(antes, {}, { stage: "approved" });
    expect(describeOfferChanges(antes, depois)).toEqual([
      "etapa do preço: internal_test → approved",
    ]);
  });
});

describe("applyOfferPatch — Basic pago (028.2)", () => {
  it("define o preço do Basic", () => {
    const out = applyOfferPatch(base(), {
      pricing: { free: { monthlyCents: 2900 } },
    });
    expect(out.pricing?.packages.free).toEqual({ monthlyCents: 2900 });
    expect(out.pricing?.packages.plus).toEqual({
      monthlyCents: 4900,
      yearlyCents: 49000,
    });
  });

  it("free: null devolve o Basic a gratuito e preserva Plus e Premium", () => {
    const paid = applyOfferPatch(base(), {
      pricing: { free: { monthlyCents: 2900 } },
    });
    const out = applyOfferPatch(paid, { pricing: { free: null } });
    expect(out.pricing?.packages.free).toBeUndefined();
    expect(out.pricing?.packages.plus).toBeDefined();
    expect(out.pricing?.packages.premium).toBeDefined();
  });

  it("Plus e Premium nunca ficam sem preço", () => {
    expect(() => applyOfferPatch(base(), { pricing: { plus: null } })).toThrow(
      SaasCatalogError,
    );
  });

  it("versão comercial continua exigindo Plus e Premium, com o Basic opcional", () => {
    const out = applyOfferPatch(
      base(),
      { pricing: { free: { monthlyCents: 2900 } } },
      { stage: "approved" },
    );
    expect(out.pricing?.stage).toBe("approved");
  });

  it("descreve a mudança de preço do Basic", () => {
    const before = base();
    const after = applyOfferPatch(before, {
      pricing: { free: { monthlyCents: 2900 } },
    });
    expect(describeOfferChanges(before, after).join(" | ")).toContain(
      "free.mensal: — → 2900",
    );
  });
});

describe("applyOfferPatch — recursos extras (029)", () => {
  const userExtra = {
    stack: "add" as const,
    moduleKey: "flow.crm",
    metric: "openDeals",
    amount: 5,
    packages: ["plus", "premium"] as ("plus" | "premium")[],
    monthlyCents: 1900,
  };

  it("cria um extra de cota e o preço fica na versão nova", () => {
    const out = applyOfferPatch(base(), {
      addons: { usuario_extra: userExtra },
    });
    expect(out.pricing?.addons?.usuario_extra).toMatchObject({
      stack: "add",
      metric: "openDeals",
      amount: 5,
      monthlyCents: 1900,
    });
  });

  it("edita o preço de um extra existente e remove com null", () => {
    const created = applyOfferPatch(base(), {
      addons: { usuario_extra: userExtra },
    });
    const edited = applyOfferPatch(created, {
      addons: { usuario_extra: { ...userExtra, monthlyCents: 2500 } },
    });
    expect(edited.pricing?.addons?.usuario_extra?.monthlyCents).toBe(2500);
    const removed = applyOfferPatch(edited, {
      addons: { usuario_extra: null },
    });
    expect(removed.pricing?.addons).toBeUndefined();
  });

  it("extra de módulo só copia módulo que já existe na versão", () => {
    const out = applyOfferPatch(base(), {
      addons: {
        crm_avulso: {
          stack: "grant",
          moduleKey: "flow.crm",
          packages: ["plus"],
          monthlyCents: 900,
        },
      },
    });
    expect(out.pricing?.addons?.crm_avulso?.module?.key).toBe("flow.crm");
    expect(() =>
      applyOfferPatch(base(), {
        addons: {
          inventado: {
            stack: "grant",
            moduleKey: "flow.nao_existe",
            packages: ["plus"],
            monthlyCents: 900,
          },
        },
      }),
    ).toThrow(SaasCatalogError);
  });

  it("recusa remover extra inexistente, preço inválido e extra sem preço de planos", () => {
    expect(() =>
      applyOfferPatch(base(), { addons: { fantasma: null } }),
    ).toThrow(SaasCatalogError);
    expect(() =>
      applyOfferPatch(base(), {
        addons: { usuario_extra: { ...userExtra, monthlyCents: 0 } },
      }),
    ).toThrow(SaasCatalogError);
    const semPreco = base({ pricing: undefined });
    expect(() =>
      applyOfferPatch(semPreco, { addons: { usuario_extra: userExtra } }),
    ).toThrow(SaasCatalogError);
  });

  it("versão comercial aprovada não aceita extra sem nova versão aprovada", () => {
    const approved = base({
      pricing: {
        stage: "approved",
        currency: "BRL",
        packages: {
          plus: { monthlyCents: 4900 },
          premium: { monthlyCents: 9900 },
        },
      },
    });
    expect(() =>
      applyOfferPatch(approved, { addons: { usuario_extra: userExtra } }),
    ).toThrow(SaasCatalogError);
  });
});

describe("applyOfferPatch — serviços de cobrança única (029.4)", () => {
  const impl = {
    label: "Implantação assistida",
    amountCents: 14900,
    packages: ["free", "plus", "premium"] as ("free" | "plus" | "premium")[],
  };

  it("cria, edita e remove um serviço sem tocar nos extras", () => {
    const created = applyOfferPatch(base(), {
      services: { implantacao: impl },
    });
    expect(created.pricing?.services?.implantacao).toEqual(impl);
    expect(created.pricing?.addons).toBeUndefined();
    const edited = applyOfferPatch(created, {
      services: { implantacao: { ...impl, amountCents: 19900 } },
    });
    expect(edited.pricing?.services?.implantacao?.amountCents).toBe(19900);
    const removed = applyOfferPatch(edited, {
      services: { implantacao: null },
    });
    expect(removed.pricing?.services).toBeUndefined();
  });

  it("recusa remover serviço inexistente, valor zero e plano vazio", () => {
    expect(() =>
      applyOfferPatch(base(), { services: { fantasma: null } }),
    ).toThrow(SaasCatalogError);
    expect(() =>
      applyOfferPatch(base(), {
        services: { implantacao: { ...impl, amountCents: 0 } },
      }),
    ).toThrow(SaasCatalogError);
    expect(() =>
      applyOfferPatch(base(), {
        services: { implantacao: { ...impl, packages: [] } },
      }),
    ).toThrow(SaasCatalogError);
  });

  it("recusa a chave ai_credit, reservada para a recarga de IA (027.3)", () => {
    expect(() =>
      applyOfferPatch(base(), { services: { ai_credit: impl } }),
    ).toThrow(/reservado/);
  });

  it("descreve a mudança", () => {
    const before = base();
    const after = applyOfferPatch(before, { services: { implantacao: impl } });
    expect(describeOfferChanges(before, after)).toContain(
      "serviço implantacao: novo (14900)",
    );
  });
});
