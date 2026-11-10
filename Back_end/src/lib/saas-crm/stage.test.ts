import { describe, expect, it } from "vitest";
import { deriveSaasCrmStage, type OrganizationCrmFacts } from "./stage";

const t = (n: number) => new Date(Date.UTC(2026, 10, n));

function facts(over: Partial<OrganizationCrmFacts> = {}): OrganizationCrmFacts {
  return { provisioned: true, subscriptions: [], assignments: [], ...over };
}

describe("deriveSaasCrmStage", () => {
  it("sem provisão é Cadastro; provisionada sem pago é Free ativo", () => {
    expect(deriveSaasCrmStage(facts({ provisioned: false }))).toBe(
      "saas_cadastro",
    );
    expect(deriveSaasCrmStage(facts())).toBe("saas_free_ativo");
  });

  it("assinatura ativa vira Plus ou Premium conforme o pacote", () => {
    const sub = (packageCode: "plus" | "premium") =>
      facts({
        subscriptions: [{ status: "active", packageCode, createdAt: t(1) }],
      });
    expect(deriveSaasCrmStage(sub("plus"))).toBe("saas_plus");
    expect(deriveSaasCrmStage(sub("premium"))).toBe("saas_premium");
  });

  it.each([
    "past_due",
    "suspended",
    "read_only",
    "cancel_at_period_end",
  ] as const)("assinatura %s é Em risco", (status) => {
    expect(
      deriveSaasCrmStage(
        facts({
          subscriptions: [{ status, packageCode: "plus", createdAt: t(1) }],
        }),
      ),
    ).toBe("saas_em_risco");
  });

  it.each(["ended", "refunded"] as const)(
    "assinatura %s é Cancelada",
    (status) => {
      expect(
        deriveSaasCrmStage(
          facts({
            subscriptions: [
              { status, packageCode: "premium", createdAt: t(1) },
            ],
          }),
        ),
      ).toBe("saas_cancelada");
    },
  );

  it("pagamento pendente ou abandonado não é pacote pago: segue Free ativo", () => {
    for (const status of ["pending_payment", "abandoned"] as const) {
      expect(
        deriveSaasCrmStage(
          facts({
            subscriptions: [{ status, packageCode: "plus", createdAt: t(1) }],
          }),
        ),
      ).toBe("saas_free_ativo");
    }
  });

  it("o fato pago mais recente vence, seja assinatura ou pacote concedido", () => {
    // Plus ativo, depois cancelado: Cancelada.
    expect(
      deriveSaasCrmStage(
        facts({
          subscriptions: [
            { status: "active", packageCode: "plus", createdAt: t(1) },
            { status: "ended", packageCode: "plus", createdAt: t(5) },
          ],
        }),
      ),
    ).toBe("saas_cancelada");
    // Cancelou e a equipe concedeu Premium depois: Premium.
    expect(
      deriveSaasCrmStage(
        facts({
          subscriptions: [
            { status: "ended", packageCode: "plus", createdAt: t(1) },
          ],
          assignments: [
            { standing: "active", packageCode: "premium", createdAt: t(9) },
          ],
        }),
      ),
    ).toBe("saas_premium");
  });

  it("a ordem dos fatos recebidos não muda o resultado", () => {
    const a = {
      status: "active",
      packageCode: "plus",
      createdAt: t(1),
    } as const;
    const b = {
      status: "suspended",
      packageCode: "plus",
      createdAt: t(2),
    } as const;
    expect(deriveSaasCrmStage(facts({ subscriptions: [a, b] }))).toBe(
      deriveSaasCrmStage(facts({ subscriptions: [b, a] })),
    );
  });
});
