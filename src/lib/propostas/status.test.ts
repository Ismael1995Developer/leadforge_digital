import { describe, it, expect } from "vitest";
import {
  canTransition,
  defaultValidUntil,
  isAwaitingAcceptance,
  isExpired,
  minValidUntilAt,
  computeFinalTotal,
  splitProposalAmounts,
  PROPOSAL_VALIDITY_DAYS,
} from "./status";
import type { ProposalItem } from "./types";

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

describe("isExpired — 'Válida até' é inclusivo no fuso da empresa", () => {
  // Como o formulário grava: `new Date("2026-09-30")` = meia-noite UTC.
  const validUntil = new Date("2026-09-30");
  const SP = "America/Sao_Paulo";

  it("sem validade não expira em nenhum momento", () => {
    expect(isExpired(null, new Date("2099-01-01T00:00:00Z"), SP)).toBe(false);
  });

  it("data futura continua válida", () => {
    expect(isExpired(validUntil, new Date("2026-09-25T12:00:00Z"), SP)).toBe(
      false,
    );
  });

  it("continua válida durante todo o último dia local (inclusive 21h de 29/09, que já é 30/09 em UTC)", () => {
    // 29/09 21:00 BRT = 30/09 00:00Z — a regra antiga já expirava aqui.
    expect(isExpired(validUntil, new Date("2026-09-30T00:00:00Z"), SP)).toBe(
      false,
    );
    // 30/09 00:00 BRT
    expect(isExpired(validUntil, new Date("2026-09-30T03:00:00Z"), SP)).toBe(
      false,
    );
    // 30/09 23:59:59.999 BRT
    expect(
      isExpired(validUntil, new Date("2026-10-01T02:59:59.999Z"), SP),
    ).toBe(false);
  });

  it("expira ao começar o dia seguinte no fuso local", () => {
    // 01/10 00:00 BRT
    expect(isExpired(validUntil, new Date("2026-10-01T03:00:00Z"), SP)).toBe(
      true,
    );
  });

  it("usa o fuso informado, não o UTC do servidor", () => {
    const now = new Date("2026-10-01T01:00:00Z"); // 30/09 22h BRT, 01/10 em UTC
    expect(isExpired(validUntil, now, SP)).toBe(false);
    expect(isExpired(validUntil, now, "UTC")).toBe(true);
    // Fuso a leste: 01/10 10:00 em Tóquio já é o dia seguinte.
    expect(isExpired(validUntil, now, "Asia/Tokyo")).toBe(true);
  });

  it("validade com horário (padrão de 7 dias) vale até o fim do dia exibido", () => {
    // Exibida como 08/10 (as telas formatam em UTC).
    const withTime = new Date("2026-10-08T01:30:00Z");
    expect(isExpired(withTime, new Date("2026-10-09T02:59:00Z"), SP)).toBe(
      false,
    );
    expect(isExpired(withTime, new Date("2026-10-09T03:00:00Z"), SP)).toBe(
      true,
    );
  });

  it("o padrão sem fuso explícito é America/Sao_Paulo", () => {
    expect(isExpired(validUntil, new Date("2026-10-01T02:00:00Z"))).toBe(false);
    expect(isExpired(validUntil, new Date("2026-10-01T03:00:00Z"))).toBe(true);
  });
});

describe("minValidUntilAt — condição SQL equivalente a isExpired", () => {
  it("é o dia local de hoje codificado como meia-noite UTC", () => {
    expect(
      minValidUntilAt(
        new Date("2026-10-01T02:59:59Z"),
        "America/Sao_Paulo",
      ).toISOString(),
    ).toBe("2026-09-30T00:00:00.000Z");
    expect(
      minValidUntilAt(
        new Date("2026-10-01T03:00:00Z"),
        "America/Sao_Paulo",
      ).toISOString(),
    ).toBe("2026-10-01T00:00:00.000Z");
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

describe("splitProposalAmounts — split recorrente/avulso com N itens (Fase 9)", () => {
  const recurring = (price: number, setupPrice?: number): ProposalItem => ({
    kind: setupPrice != null ? "combo" : "service",
    refId: "r1",
    name: "Recorrente",
    price,
    billingType: "RECURRING",
    ...(setupPrice != null ? { setupPrice } : {}),
  });
  const oneTime = (price: number, quantity?: number): ProposalItem => ({
    kind: "service",
    refId: "o1",
    name: "Avulso",
    price,
    billingType: "ONE_TIME",
    ...(quantity != null ? { quantity } : {}),
  });

  it("1 item recorrente: recurringNet = price, setupNet = 0", () => {
    const r = splitProposalAmounts([recurring(700)], null);
    expect(r.recurringNet).toBe(700);
    expect(r.setupNet).toBe(0);
    expect(r.hasRecurring).toBe(true);
  });

  it("1 item avulso: vai inteiro pro setupNet, recurringNet = 0", () => {
    const r = splitProposalAmounts([oneTime(400)], null);
    expect(r.recurringNet).toBe(0);
    expect(r.setupNet).toBe(400);
    expect(r.hasRecurring).toBe(false);
  });

  it("3 itens recorrentes: soma os 3 no recurringNet (exemplo do briefing)", () => {
    const items = [recurring(700), recurring(600), recurring(250)];
    const r = splitProposalAmounts(items, null);
    expect(r.recurringNet).toBe(1550);
    expect(r.setupNet).toBe(0);
  });

  it("recorrente + avulso juntos: cada um no seu balde, sem misturar", () => {
    const items = [
      recurring(700),
      recurring(600),
      recurring(250),
      oneTime(400),
    ];
    const r = splitProposalAmounts(items, null);
    expect(r.recurringNet).toBe(1550);
    expect(r.setupNet).toBe(400);
    expect(r.hasRecurring).toBe(true);
  });

  it("setupPrice de um combo recorrente soma no mesmo balde do item avulso", () => {
    const items = [recurring(1000, 300), oneTime(150)];
    const r = splitProposalAmounts(items, null);
    expect(r.recurringNet).toBe(1000);
    expect(r.setupNet).toBe(450); // 300 (setup do combo) + 150 (avulso)
  });

  it("desconto percentual aplica igual nos dois baldes", () => {
    const items = [recurring(1000), oneTime(500)];
    const r = splitProposalAmounts(items, 10);
    expect(r.recurringNet).toBe(900);
    expect(r.setupNet).toBe(450);
  });

  it("quantidade multiplica o preço unitário da linha", () => {
    const items = [oneTime(100, 3)];
    const r = splitProposalAmounts(items, null);
    expect(r.setupNet).toBe(300);
  });

  it("lista vazia devolve tudo zerado, sem recorrência", () => {
    const r = splitProposalAmounts([], null);
    expect(r.recurringNet).toBe(0);
    expect(r.setupNet).toBe(0);
    expect(r.hasRecurring).toBe(false);
  });
});
