import { describe, expect, it } from "vitest";
import { proposalJourneyLabel } from "./jornada";

const base = {
  status: "ACCEPTED",
  hasClient: false,
  invoicePaid: false,
  registrationIssued: false,
  registrationCompleted: false,
  onboardingStarted: false,
};

describe("proposalJourneyLabel", () => {
  it("separa pagamento confirmado de cliente convertido", () => {
    expect(proposalJourneyLabel({ ...base, invoicePaid: true })).toBe(
      "Pagamento confirmado",
    );
    expect(
      proposalJourneyLabel({
        ...base,
        invoicePaid: true,
        registrationIssued: true,
      }),
    ).toBe("Cadastro pendente");
    expect(
      proposalJourneyLabel({
        ...base,
        invoicePaid: true,
        hasClient: true,
      }),
    ).toBe("Cliente convertido");
    expect(
      proposalJourneyLabel({
        ...base,
        invoicePaid: true,
        hasClient: true,
        onboardingStarted: true,
      }),
    ).toBe("Onboarding iniciado");
  });

  it("proposta ainda não aceita não fala de pagamento", () => {
    expect(proposalJourneyLabel({ ...base, status: "SENT" })).toBe("Enviada");
    expect(proposalJourneyLabel({ ...base, status: "VIEWED" })).toBe(
      "Aguardando aceite",
    );
    expect(proposalJourneyLabel(base)).toBe("Aguardando pagamento");
  });
});
