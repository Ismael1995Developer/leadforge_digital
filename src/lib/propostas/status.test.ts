import { describe, it, expect } from "vitest";
import {
  canTransition,
  defaultValidUntil,
  isAwaitingAcceptance,
  isExpired,
  computeFinalTotal,
  PROPOSAL_VALIDITY_DAYS,
} from "./status";

describe("canTransition — máquina de estados da proposta (§13)", () => {
  it("permite as transições esperadas do fluxo público", () => {
    expect(canTransition("DRAFT", "SENT")).toBe(true);
    expect(canTransition("SENT", "VIEWED")).toBe(true);
    expect(canTransition("SENT", "ACCEPTED")).toBe(true);
    expect(canTransition("VIEWED", "ACCEPTED")).toBe(true);
    expect(canTransition("VIEWED", "REJECTED")).toBe(true);
    expect(canTransition("SENT", "EXPIRED")).toBe(true);
    expect(canTransition("VIEWED", "EXPIRED")).toBe(true);
  });

  it("bloqueia pular direto de DRAFT para ACCEPTED", () => {
    expect(canTransition("DRAFT", "ACCEPTED")).toBe(false);
  });

  it("estados terminais não permitem nenhuma transição", () => {
    expect(canTransition("ACCEPTED", "REJECTED")).toBe(false);
    expect(canTransition("ACCEPTED", "VIEWED")).toBe(false);
    expect(canTransition("REJECTED", "ACCEPTED")).toBe(false);
    expect(canTransition("EXPIRED", "ACCEPTED")).toBe(false);
  });

  it("não permite regressão de VIEWED para SENT", () => {
    expect(canTransition("VIEWED", "SENT")).toBe(false);
  });

  it("ACEITA só conclui pela assinatura do contrato", () => {
    expect(canTransition("ACCEPTED", "COMPLETED")).toBe(true);
    // Concluída é terminal: a cobrança já foi liberada, não há volta.
    expect(canTransition("COMPLETED", "ACCEPTED")).toBe(false);
    expect(canTransition("COMPLETED", "CANCELLED")).toBe(false);
  });

  it("proposta expirada não pode ser aceita sem novo envio", () => {
    expect(canTransition("EXPIRED", "ACCEPTED")).toBe(false);
    expect(canTransition("EXPIRED", "SENT")).toBe(false);
  });

  it("permite cancelar enquanto o cliente ainda não decidiu", () => {
    expect(canTransition("DRAFT", "CANCELLED")).toBe(true);
    expect(canTransition("SENT", "CANCELLED")).toBe(true);
    expect(canTransition("VIEWED", "CANCELLED")).toBe(true);
    expect(canTransition("ACCEPTED", "CANCELLED")).toBe(true);
  });
});

describe("validade da proposta", () => {
  it("o padrão é 7 dias corridos", () => {
    expect(PROPOSAL_VALIDITY_DAYS).toBe(7);
    const now = new Date("2026-07-28T10:00:00.000Z");
    expect(defaultValidUntil(now).toISOString()).toBe(
      "2026-08-04T10:00:00.000Z",
    );
  });

  it("SENT e VIEWED são os estados de aguardando aceite", () => {
    expect(isAwaitingAcceptance("SENT")).toBe(true);
    expect(isAwaitingAcceptance("VIEWED")).toBe(true);
    expect(isAwaitingAcceptance("DRAFT")).toBe(false);
    expect(isAwaitingAcceptance("ACCEPTED")).toBe(false);
    expect(isAwaitingAcceptance("EXPIRED")).toBe(false);
  });
});

describe("isExpired — validade da proposta (§13)", () => {
  it("sem validade definida, nunca expira", () => {
    expect(isExpired(null)).toBe(false);
  });

  it("data no passado está expirada", () => {
    expect(isExpired("2020-01-01T00:00:00.000Z")).toBe(true);
  });

  it("data no futuro não está expirada", () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect(isExpired(future)).toBe(false);
  });

  it("aceita Date além de string", () => {
    expect(isExpired(new Date("2020-01-01"))).toBe(true);
  });
});

describe("computeFinalTotal — desconto real de Pix (§14)", () => {
  it("aplica 5% de desconto para pix", () => {
    expect(computeFinalTotal(1000, "pix")).toBe(950);
  });

  it("não aplica desconto para outras formas de pagamento", () => {
    expect(computeFinalTotal(1000, "credit_card")).toBe(1000);
    expect(computeFinalTotal(1000, "boleto")).toBe(1000);
  });

  it("sem forma de pagamento informada, mantém o total cheio", () => {
    expect(computeFinalTotal(1000, null)).toBe(1000);
    expect(computeFinalTotal(1000, undefined)).toBe(1000);
  });

  it("arredonda para centavos", () => {
    expect(computeFinalTotal(333.33, "pix")).toBeCloseTo(316.66, 2);
  });
});
