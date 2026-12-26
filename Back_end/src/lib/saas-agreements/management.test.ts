/** Feature-079: partes puras da gestão (situação, dados, arquivos, números). */
import { describe, expect, it } from "vitest";

import { checkAgreementFile } from "./files";
import {
  agreementProfileSchema,
  displayStatus,
  statusChangeRefusal,
} from "./profile";
import {
  addMember,
  conversionRate,
  emptyNumbers,
  resultsTable,
  type MemberFact,
} from "./results";
import { agreementChargesLeft, agreementTerms } from "./rules";

const NOW = new Date("2027-01-15T12:00:00Z");
const PAST = new Date("2027-01-01T00:00:00Z");
const FUTURE = new Date("2027-02-01T00:00:00Z");

describe("situação do convênio", () => {
  it("expirado é calculado pelo vencimento; negociação e encerrado não expiram", () => {
    const s = (status: string, validUntil: Date | null) =>
      displayStatus({ status, validUntil }, NOW);
    expect(s("ACTIVE", null)).toBe("ACTIVE");
    expect(s("ACTIVE", FUTURE)).toBe("ACTIVE");
    expect(s("ACTIVE", PAST)).toBe("EXPIRED");
    expect(s("PAUSED", PAST)).toBe("EXPIRED");
    expect(s("NEGOTIATION", PAST)).toBe("NEGOTIATION");
    expect(s("ENDED", PAST)).toBe("ENDED");
  });

  it("transições: negociação não volta, encerrado é definitivo", () => {
    expect(statusChangeRefusal("NEGOTIATION", "ACTIVE")).toBeNull();
    expect(statusChangeRefusal("NEGOTIATION", "ENDED")).toBeNull();
    expect(statusChangeRefusal("PAUSED", "ACTIVE")).toBeNull();
    expect(statusChangeRefusal("NEGOTIATION", "PAUSED")).not.toBeNull();
    expect(statusChangeRefusal("ACTIVE", "NEGOTIATION")).not.toBeNull();
    expect(statusChangeRefusal("ENDED", "ACTIVE")).not.toBeNull();
  });
});

describe("dados da instituição", () => {
  it("recusa CNPJ errado, e-mail inválido e site que não seja http(s)", () => {
    const ok = (v: object) => agreementProfileSchema.safeParse(v).success;
    expect(
      ok({ cnpj: "11.222.333/0001-81", website: "https://a.example" }),
    ).toBe(true);
    expect(ok({ cnpj: "11.222.333/0001-82" })).toBe(false);
    expect(ok({ contactEmail: "sem-arroba" })).toBe(false);
    expect(ok({ website: "javascript:alert(1)" })).toBe(false);
    expect(ok({ category: "inexistente" })).toBe(false);
    expect(ok({ logoPath: "../../etc/passwd" })).toBe(false);
  });

  it("campo ausente não vira nulo; campo vazio vira", () => {
    expect(agreementProfileSchema.parse({ website: " " })).toEqual({
      website: null,
    });
  });
});

describe("arquivos", () => {
  const file = (content: string | Uint8Array<ArrayBuffer>, name: string) =>
    new File([content], name);
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  it("termo: só PDF de verdade, com o nome limpo", async () => {
    await expect(
      checkAgreementFile("document", file("<html></html>", "termo.pdf")),
    ).rejects.toThrow(/PDF/);
    const ok = await checkAgreementFile(
      "document",
      file("%PDF-1.7 x", "Termo 2027.exe"),
    );
    expect([ok.name, ok.type]).toEqual(["Termo 2027.pdf", "application/pdf"]);
  });

  it("logo: SVG é recusado e a extensão vem dos bytes", async () => {
    await expect(
      checkAgreementFile("logo", file("<svg onload=x>", "logo.png")),
    ).rejects.toThrow(/PNG/);
    expect((await checkAgreementFile("logo", file(PNG, "a.svg"))).name).toBe(
      "logo.png",
    );
  });

  it("recusa arquivo acima do limite", async () => {
    await expect(
      checkAgreementFile(
        "logo",
        file(new Uint8Array(2 * 1024 * 1024 + 1), "a"),
      ),
    ).rejects.toThrow(/2 MB/);
  });
});

type Sub = MemberFact["subscriptions"][number];
const charge = (over: Partial<Sub["charges"][number]> = {}) => ({
  status: "paid",
  paidAt: PAST,
  periodStart: PAST,
  amountCents: 7500,
  lines: [
    { code: "package.plus", amountCents: 10000 },
    { code: "discount.r1", amountCents: -2500 },
  ],
  ...over,
});
const member = (over: Partial<MemberFact> = {}): MemberFact => ({
  source: "trial",
  trialEndsAt: null,
  subscriptions: [],
  couponRedemptionIds: new Set(["r1"]),
  ...over,
});
const sub = (over: Partial<Sub> = {}): Sub => ({
  status: "active",
  billingCycle: "monthly",
  charges: [charge()],
  ...over,
});
const count = (...members: MemberFact[]) => {
  const n = emptyNumbers();
  for (const m of members) addMember(n, m, NOW);
  return n;
};

describe("indicadores", () => {
  it("separa cadastro, teste vigente, teste vencido e pagante", () => {
    const n = count(
      member({ trialEndsAt: FUTURE }),
      member({ trialEndsAt: PAST }),
      member({ trialEndsAt: FUTURE, subscriptions: [sub()] }),
      member({ source: "checkout", subscriptions: [sub({ charges: [] })] }),
    );
    expect(n).toEqual({
      signups: 3,
      checkoutJoins: 1,
      onTrial: 1,
      paying: 1,
      converted: 1,
      canceled: 0,
      mrrCents: 7500,
      discountCents: 2500,
    });
    expect(conversionRate(n)).toBe(0.25);
    expect(conversionRate(emptyNumbers())).toBeNull();
  });

  it("receita: última cobrança, anual ÷ 12, sem abater crédito de indicação", () => {
    const later = charge({ periodStart: NOW, amountCents: 10000, lines: [] });
    expect(
      count(member({ subscriptions: [sub({ charges: [later, charge()] })] }))
        .mrrCents,
    ).toBe(10000);
    const yearly = sub({
      billingCycle: "yearly",
      charges: [
        charge({
          amountCents: 115000,
          lines: [{ code: "credit.c1", amountCents: -5000 }],
        }),
      ],
    });
    expect(count(member({ subscriptions: [yearly] })).mrrCents).toBe(10000);
  });

  it("cancelada já pagou e não tem outra; quem voltou não conta", () => {
    const ended = sub({ status: "ended" });
    expect(count(member({ subscriptions: [ended] }))).toMatchObject({
      canceled: 1,
      paying: 0,
      converted: 1,
      mrrCents: 0,
      discountCents: 2500,
    });
    expect(count(member({ subscriptions: [ended, sub()] }))).toMatchObject({
      canceled: 0,
      paying: 1,
    });
    expect(
      count(
        member({ subscriptions: [sub({ status: "abandoned", charges: [] })] }),
      ).canceled,
    ).toBe(0);
  });

  it("estorno tira receita e desconto; cupom de fora do convênio não soma", () => {
    const refunded = sub({
      status: "refunded",
      charges: [charge({ status: "refunded" })],
    });
    expect(count(member({ subscriptions: [refunded] }))).toMatchObject({
      mrrCents: 0,
      discountCents: 0,
      canceled: 1,
    });
    expect(
      count(member({ subscriptions: [sub()], couponRedemptionIds: new Set() }))
        .discountCents,
    ).toBe(0);
  });

  it("a planilha neutraliza fórmula no nome do parceiro", () => {
    const n = emptyNumbers();
    const table = resultsTable({
      days: null,
      active: 1,
      negotiating: 0,
      truncated: false,
      totals: { ...n, conversion: null },
      rows: [
        {
          ...n,
          id: "x",
          code: "ABC",
          partnerName: "=HYPERLINK(1)",
          category: null,
          displayStatus: "ACTIVE",
          conversion: null,
        },
      ],
    });
    expect(table[1]![0]).toBe("'=HYPERLINK(1)");
    expect(table[1]).toHaveLength(table[0]!.length);
  });
});

it("cobranças com desconto: mensal, anual arredonda para cima, vitalício", () => {
  const terms = (months: number | null) =>
    agreementTerms([
      { type: "discount", discountType: "PERCENT", value: 10, months },
    ]);
  expect(agreementChargesLeft(terms(24), "monthly", 4)).toBe(20);
  expect(agreementChargesLeft(terms(18), "yearly", 0)).toBe(2);
  expect(agreementChargesLeft(terms(12), "yearly", 24)).toBe(0);
  expect(agreementChargesLeft(terms(null), "monthly", 99)).toBeNull();
});
