import { describe, expect, it } from "vitest";
import {
  MAX_ATTRIBUTIONS_PER_CODE_PER_DAY,
  canonicalEmail,
  evaluateAttribution,
  type AttributionFacts,
} from "./antifraud";
import {
  REFERRAL_COOKIE,
  REFERRAL_COOKIE_MAX_AGE,
  referralCookieOptions,
  resolveSignupRef,
} from "./cookie";
import { defaultProgram, programUpdateSchema } from "./growth";

const ok: AttributionFacts = {
  codeActive: true,
  programActive: true,
  referrerEmails: ["dono@indicador.test"],
  referredEmail: "novo@cliente.test",
  recentForCode: 0,
};

describe("canonicalEmail", () => {
  it("ignora caixa, +etiqueta e pontos do Gmail", () => {
    expect(canonicalEmail("A.B+promo@Gmail.com")).toBe("ab@gmail.com");
    expect(canonicalEmail("ab@googlemail.com")).toBe("ab@gmail.com");
  });
  it("mantém pontos em outros domínios", () => {
    expect(canonicalEmail("a.b@empresa.com.br")).toBe("a.b@empresa.com.br");
  });
});

describe("evaluateAttribution (antifraude)", () => {
  it("indicação comum vale", () => {
    expect(evaluateAttribution(ok)).toBeNull();
  });

  it("recusa a autoindicação, inclusive por variação do mesmo e-mail", () => {
    expect(
      evaluateAttribution({ ...ok, referredEmail: "DONO@indicador.test" }),
    ).toBe("SELF_REFERRAL");
    expect(
      evaluateAttribution({
        ...ok,
        referrerEmails: ["pessoa@gmail.com"],
        referredEmail: "p.e.s.s.o.a+teste@gmail.com",
      }),
    ).toBe("SELF_REFERRAL");
  });

  it("afiliado não indica a si mesmo", () => {
    expect(
      evaluateAttribution({
        ...ok,
        referrerEmails: [],
        affiliateEmail: "afiliado@externo.test",
        referredEmail: "afiliado@externo.test",
      }),
    ).toBe("SELF_REFERRAL");
  });

  it("recusa código ou programa desativado", () => {
    expect(evaluateAttribution({ ...ok, codeActive: false })).toBe(
      "CODE_INACTIVE",
    );
    expect(evaluateAttribution({ ...ok, programActive: false })).toBe(
      "PROGRAM_INACTIVE",
    );
  });

  it("recusa a mesma organização", () => {
    expect(evaluateAttribution({ ...ok, sameOrganization: true })).toBe(
      "SAME_ORGANIZATION",
    );
  });

  it("segura o excesso de atribuições do mesmo código em 24 h", () => {
    expect(
      evaluateAttribution({
        ...ok,
        recentForCode: MAX_ATTRIBUTIONS_PER_CODE_PER_DAY - 1,
      }),
    ).toBeNull();
    expect(
      evaluateAttribution({
        ...ok,
        recentForCode: MAX_ATTRIBUTIONS_PER_CODE_PER_DAY,
      }),
    ).toBe("RATE_LIMITED");
  });
});

describe("cookie lf_ref", () => {
  it("dura 30 dias, é HttpOnly e Lax", () => {
    expect(REFERRAL_COOKIE).toBe("lf_ref");
    expect(REFERRAL_COOKIE_MAX_AGE).toBe(30 * 24 * 60 * 60);
    expect(referralCookieOptions(true)).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
    });
  });

  it("o link do corpo vale mais que o cookie; valor inválido é descartado", () => {
    expect(resolveSignupRef("abcdefgh", "ZZZZZZZZ")).toBe("ABCDEFGH");
    expect(resolveSignupRef(undefined, "zzzzzzzz")).toBe("ZZZZZZZZ");
    expect(resolveSignupRef("invalido!", "OOOOOOOO")).toBeNull();
    expect(resolveSignupRef(undefined, undefined)).toBeNull();
  });
});

describe("programa de indicação por produto", () => {
  it("sem registro vale o padrão legado (2 assentos, sem carência)", () => {
    expect(defaultProgram("leadforge_flow")).toMatchObject({
      active: true,
      rewardType: "SEATS",
      rewardAmount: 2,
      validationDays: 0,
      isDefault: true,
    });
  });

  const base = {
    active: true,
    rewardType: "CREDIT_FIXED" as const,
    rewardAmount: 5000,
    rewardMonths: null,
    validationDays: 7,
    maxRewardsPerReferrer: null,
    affiliateCommissionBps: null,
  };

  it("aceita crédito fixo e recusa campo desconhecido", () => {
    expect(programUpdateSchema.safeParse(base).success).toBe(true);
    expect(programUpdateSchema.safeParse({ ...base, extra: 1 }).success).toBe(
      false,
    );
  });

  it("assentos exigem a duração em meses; percentual vai até 100%", () => {
    expect(
      programUpdateSchema.safeParse({
        ...base,
        rewardType: "SEATS",
        rewardAmount: 2,
      }).success,
    ).toBe(false);
    expect(
      programUpdateSchema.safeParse({
        ...base,
        rewardType: "SEATS",
        rewardAmount: 2,
        rewardMonths: 12,
      }).success,
    ).toBe(true);
    expect(
      programUpdateSchema.safeParse({
        ...base,
        rewardType: "DISCOUNT",
        rewardAmount: 10_001,
      }).success,
    ).toBe(false);
  });
});
