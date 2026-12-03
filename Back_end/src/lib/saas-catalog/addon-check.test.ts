/** Extras que cobram e não entregam (dados sintéticos; preços fictícios). */
import { describe, expect, it } from "vitest";
import { auditAddons } from "./addon-check";
import {
  addonAmountText,
  addonLabelMetricConflict,
  ERP_METRICS,
} from "./labels";
import { applyOfferPatch } from "./offer-patch";
import { parseOfferSnapshot } from "./publication";
import { legisproLimitsFromRights } from "../saas-legispro-bridge/modules";
import type { AddonOffer } from "./types";

const mod = (key: string, limits: Record<string, number>) => ({
  key,
  features: ["x"],
  write: true,
  limits,
});
const essencial = (users: number) => mod("jur.essencial", { users });
const processos = (activeProcesses: number) =>
  mod("jur.processos", { activeProcesses });
const documentos = (storageGb: number) => mod("jur.documentos", { storageGb });
const sij = (limits: Record<string, number> = {}) => mod("jur.sij", limits);

function offer(
  addons: Record<string, AddonOffer>,
  sijLimits: Record<string, number> = {},
) {
  return parseOfferSnapshot({
    packages: {
      free: [essencial(1), processos(10), documentos(1)],
      plus: [essencial(3), processos(50), documentos(5), sij(sijLimits)],
      premium: [essencial(9), processos(90), documentos(9), sij(sijLimits)],
    },
    promotion: null,
    pricing: {
      stage: "approved",
      currency: "BRL",
      packages: { plus: { monthlyCents: 100 }, premium: { monthlyCents: 200 } },
      addons,
    },
  });
}
const add = (
  moduleKey: string,
  metric: string,
  label: string,
  over: Partial<AddonOffer> = {},
): AddonOffer => ({
  stack: "add",
  moduleKey,
  metric,
  label,
  amount: 1,
  packages: ["plus", "premium"],
  monthlyCents: 100,
  ...over,
});
const codes = (
  addon: AddonOffer,
  sijLimits?: Record<string, number>,
): string[] => [
  ...new Set(
    auditAddons(offer({ extra_teste: addon }, sijLimits), "erp_juridico").map(
      (i) => i.code,
    ),
  ),
];

describe("auditAddons — adicionais coerentes", () => {
  it.each([
    ["usuários", add("jur.essencial", "users", "Usuário adicional")],
    ["processos", add("jur.processos", "activeProcesses", "Processos extra")],
    [
      "armazenamento",
      add("jur.documentos", "storageGb", "Armazenamento 10 GB"),
    ],
    [
      "OAB no DJEN até o teto",
      add("jur.processos", "djenOabs", "OAB adicional", { maxUnits: 4 }),
    ],
  ])("%s: sem problema", (_name, addon) => {
    expect(codes(addon)).toEqual([]);
  });

  it("monitoramento (OAB no SIJ) e retroativo: sem problema quando o plano define a cota", () => {
    const limits = { sijOabs: 1, sijRetroMonths: 3 };
    expect(
      codes(add("jur.sij", "sijOabs", "OAB no monitoramento"), limits),
    ).toEqual([]);
    expect(
      codes(
        add("jur.sij", "sijRetroMonths", "Retroativo adicional", { amount: 3 }),
        limits,
      ),
    ).toEqual([]);
  });
});

describe("auditAddons — cobra e não entrega", () => {
  it("nome de processos monitorados somando usuários", () => {
    expect(
      codes(
        add("jur.essencial", "users", "Processos Extra Monitoramento", {
          amount: 50,
        }),
      ),
    ).toEqual(["LABEL_METRIC"]);
  });

  it("processo monitorado não é processo cadastrado", () => {
    expect(
      addonLabelMetricConflict(
        "Processos Extra Monitoramento",
        "activeProcesses",
      ),
    ).toBe(true);
    expect(
      addonLabelMetricConflict("Processos adicionais", "activeProcesses"),
    ).toBe(false);
  });

  it("módulo ausente no plano, cota ausente no módulo e métrica no módulo errado", () => {
    expect(codes(add("jur.outro", "users", "Usuário adicional"))).toEqual([
      "MODULE_MISSING",
    ]);
    // A ponte só lê usuários de jur.essencial: somar em jur.processos se perde.
    expect(codes(add("jur.processos", "users", "Usuário adicional"))).toEqual([
      "METRIC_MISSING",
    ]);
    // Sem cota no plano, +1 OAB no SIJ viraria 1, que todos já têm.
    expect(codes(add("jur.sij", "sijOabs", "OAB no monitoramento"))).toEqual([
      "METRIC_MISSING",
    ]);
  });

  it("soma acima do teto do LegisPro", () => {
    expect(
      codes(add("jur.processos", "djenOabs", "OAB adicional", { maxUnits: 5 })),
    ).toEqual(["OVER_CAP"]);
    expect(
      codes(add("jur.sij", "sijRetroMonths", "Retroativo", { amount: 12 }), {
        sijRetroMonths: 3,
      }),
    ).toEqual(["OVER_CAP"]);
  });

  it("libera módulo que os planos aceitos já têm", () => {
    expect(
      codes({
        stack: "grant",
        moduleKey: "jur.sij",
        module: sij(),
        label: "Publicações",
        packages: ["plus", "premium"],
        monthlyCents: 100,
      }),
    ).toEqual(["NO_EFFECT"]);
  });
});

describe("publicação nova", () => {
  const wrong = add("jur.essencial", "users", "Processos Extra Monitoramento", {
    amount: 50,
  });
  const base = offer({ processos_extra_monitoramento: wrong });
  const options = { stage: "approved", productKey: "erp_juridico" } as const;

  it("recusa herdar o extra errado, mesmo quando a mudança é outra", () => {
    expect(() =>
      applyOfferPatch(
        base,
        { limits: { plus: { "jur.essencial": { users: 4 } } } },
        options,
      ),
    ).toThrowError(/Processos Extra Monitoramento/);
  });

  it("aceita depois de corrigir nome e cota; preço e a versão antiga não mudam", () => {
    const before = JSON.stringify(base);
    const next = applyOfferPatch(
      base,
      {
        addons: {
          processos_extra_monitoramento: {
            stack: "add",
            moduleKey: "jur.processos",
            metric: "activeProcesses",
            label: "Processos adicionais",
            amount: 50,
            packages: ["plus", "premium"],
            monthlyCents: wrong.monthlyCents,
          },
        },
      },
      options,
    );
    const fixed = next.pricing?.addons?.processos_extra_monitoramento;
    expect(fixed).toMatchObject({
      moduleKey: "jur.processos",
      metric: "activeProcesses",
      amount: 50,
      monthlyCents: wrong.monthlyCents,
    });
    // Quem já contratou segue na versão congelada.
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe("texto e cota enviados ao LegisPro", () => {
  it("texto com unidade certa", () => {
    const text = (metric: string, amount: number) =>
      addonAmountText(metric, amount, ERP_METRICS[metric]);
    expect(text("sijOabs", 1)).toBe("+1 OAB no monitoramento jurídico");
    expect(text("sijOabs", 2)).toBe("+2 OABs no monitoramento jurídico");
    expect(text("sijRetroMonths", 3)).toBe(
      "+3 meses de retroativo do monitoramento",
    );
  });

  it("cada cota sai do módulo certo", () => {
    const resolved = (moduleKey: string, limits: Record<string, number>) =>
      ({
        moduleKey,
        access: "operate",
        write: true,
        killedByFlag: false,
        limits,
        sources: ["package", "addon"],
      }) as never;
    expect(
      legisproLimitsFromRights(
        {
          modules: [
            resolved("jur.essencial", { users: 4 }),
            resolved("jur.processos", { activeProcesses: 100, djenOabs: 2 }),
            resolved("jur.documentos", { storageGb: 15 }),
            resolved("jur.sij", { sijOabs: 2, sijRetroMonths: 6 }),
          ],
        },
        { sijLimits: true },
      ),
    ).toEqual({
      users: 4,
      activeProcesses: 100,
      djenOabs: 3,
      storageGb: 15,
      sijOabs: 2,
      sijRetroMonths: 6,
    });
  });
});
