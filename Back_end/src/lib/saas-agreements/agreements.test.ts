import { describe, expect, it } from "vitest";

import { compareIdentity } from "./admin";
import { checkIdentity, normalizeOab } from "./identity";
import { agreementRefusal } from "./join";
import { agreementMailText } from "./mail";
import {
  agreementDiscountCents,
  agreementRulesSchema,
  agreementTerms,
  describeDiscount,
  parseTerms,
  requirementsOf,
  type AgreementRule,
} from "./rules";
import { agreementCreateSchema, normalizeAgreementCode } from "./validation";

const discount = (over: object = {}): AgreementRule =>
  ({
    type: "discount",
    discountType: "PERCENT",
    value: 25,
    months: 24,
    ...over,
  }) as AgreementRule;
const env = { TRIAL_CLAIM_HMAC_SECRET: "k".repeat(40) };
const keyring = {
  current: { version: 1, secret: "k".repeat(40) },
  previous: null,
} as never;

describe("regras do convênio", () => {
  it("aceita combinações e recusa repetida, vazia ou sem benefício", () => {
    const ok = (rules: unknown) =>
      agreementRulesSchema.safeParse(rules).success;
    expect(ok([{ type: "trial", days: 30 }])).toBe(true);
    expect(ok([discount(), { type: "cpf" }])).toBe(true);
    expect(ok([])).toBe(false);
    expect(ok([{ type: "oab", ufs: ["RS"] }])).toBe(false);
    expect(ok([discount(), discount()])).toBe(false);
    expect(ok([discount({ value: 91 })])).toBe(false);
    expect(ok([{ type: "trial", days: 91 }])).toBe(false);
    expect(ok([discount(), { type: "oab", ufs: ["XX"] }])).toBe(false);
    expect(
      ok([
        { type: "trial", days: 1 },
        { type: "plans", packages: [], cycles: [] },
      ]),
    ).toBe(false);
  });

  it("converte meses em cobranças: mensal, anual e vitalício", () => {
    const cents = (
      months: number | null,
      billingCycle: string,
      usedMonths: number,
    ) =>
      agreementDiscountCents(agreementTerms([discount({ months })]), {
        packageCode: "plus",
        billingCycle,
        baseCents: 1000,
        usedMonths,
      });
    expect(cents(24, "monthly", 23)).toBe(250);
    expect(cents(24, "monthly", 24)).toBe(0);
    expect(cents(24, "yearly", 12)).toBe(250);
    expect(cents(24, "yearly", 24)).toBe(0);
    expect(cents(null, "monthly", 999)).toBe(250);
  });

  it("limita por plano e ciclo, e lista vazia vale para todos", () => {
    const terms = agreementTerms([
      discount(),
      { type: "plans", packages: ["premium"], cycles: [] },
    ]);
    const ctx = { billingCycle: "monthly", baseCents: 1000, usedMonths: 0 };
    expect(agreementDiscountCents(terms, { ...ctx, packageCode: "plus" })).toBe(
      0,
    );
    expect(
      agreementDiscountCents(terms, { ...ctx, packageCode: "premium" }),
    ).toBe(250);
  });

  it("condições gravadas inválidas lançam, em vez de virar sem desconto", () => {
    expect(() => parseTerms({ trialDays: 30 })).toThrow();
    expect(describeDiscount(agreementTerms([discount({ months: null })]))).toBe(
      "25% de desconto enquanto durar o convênio",
    );
  });
});

describe("identidade", () => {
  const req = requirementsOf([
    { type: "oab", ufs: ["RS"] },
    { type: "cpf" },
    discount(),
  ]);
  const input = {
    nome: "Pessoa Fictícia",
    oab: "012.345",
    uf: "rs",
    cpf: "529.982.247-25",
  };

  it("normaliza a OAB e devolve só HMAC", () => {
    expect(normalizeOab(" 012.345 ")).toBe("12345");
    expect(normalizeOab("12345678")).toBeNull();
    expect(normalizeOab("RS123")).toBeNull();
    const out = checkIdentity(req, input, keyring);
    expect(out).toMatchObject({ oabUf: "RS", keyVersion: 1 });
    expect(JSON.stringify(out)).not.toMatch(/12345"|52998224725/);
    expect(out.oab!.write).toBe(
      checkIdentity(req, { ...input, oab: "12345" }, keyring).oab!.write,
    );
  });

  it.each([
    [{ nome: "Pessoa" }, "NAME_REQUIRED"],
    [{ oab: "" }, "OAB_REQUIRED"],
    [{ uf: "SC" }, "UF_NOT_ACCEPTED"],
    [{ oab: "abc" }, "OAB_INVALID"],
    [{ cpf: "111.111.111-11" }, "CPF_INVALID"],
  ])("recusa %j com %s", (over, reason) => {
    expect(() => checkIdentity(req, { ...input, ...over }, keyring)).toThrow(
      expect.objectContaining({ reason }),
    );
  });

  it("sem segredo falha fechada", () => {
    expect(() => checkIdentity(req, input, null)).toThrow(
      expect.objectContaining({ reason: "UNAVAILABLE" }),
    );
  });

  it("conferência do Master: só confere com o dado certo e com segredo", () => {
    const saved = checkIdentity(req, input, keyring);
    const row = {
      oabUf: "RS",
      oabDigest: saved.oab!.write,
      cpfDigest: null,
    };
    expect(compareIdentity(row, { oab: "12.345" }, env).matches).toBe(true);
    expect(compareIdentity(row, { oab: "54321" }, env).matches).toBe(false);
    expect(compareIdentity(row, {}, env).matches).toBe(false);
    expect(compareIdentity(row, { oab: "12345" }, {}).matches).toBe(false);
  });
});

describe("janela, código e e-mail", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  const row = {
    status: "ACTIVE",
    validFrom: null as Date | null,
    validUntil: null as Date | null,
    usageLimit: null as number | null,
  };
  it.each([
    [{}, null],
    [{ status: "PAUSED" }, "PAUSED"],
    [{ status: "ENDED" }, "ENDED"],
    [{ validFrom: new Date("2027-01-11") }, "NOT_STARTED"],
    [{ validUntil: now }, "EXPIRED"],
    [{ usageLimit: 3 }, "LIMIT_REACHED"],
  ])("%j → %s", (over, expected) => {
    expect(agreementRefusal({ ...row, ...over }, 3, now)).toBe(expected);
  });

  it("código: normaliza e recusa fora do formato", () => {
    expect(normalizeAgreementCode(" parceiro-1 ")).toBe("PARCEIRO-1");
    expect(normalizeAgreementCode("a b")).toBeNull();
    expect(normalizeAgreementCode(undefined)).toBeNull();
    expect(
      agreementCreateSchema.safeParse({
        code: "PARCEIRO",
        partnerName: "Parceiro",
        rules: [discount()],
        validFrom: "2027-02-01T00:00:00Z",
        validUntil: "2027-01-01T00:00:00Z",
      }).success,
    ).toBe(false);
  });

  it("e-mail diz o que muda e quando", () => {
    const base = {
      brand: "LegisPro",
      partnerName: "Parceiro",
      discount: "25%",
    };
    expect(
      agreementMailText({ ...base, kind: "approved" }).paragraphs.join(" "),
    ).toMatch(/próxima cobrança/);
    expect(
      agreementMailText({ ...base, kind: "benefit_off" }).paragraphs.join(" "),
    ).toMatch(/preço normal/);
  });
});
