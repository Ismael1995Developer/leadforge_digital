import { describe, it, expect } from "vitest";
import {
  canBillContract,
  canTransition,
  computeSignatureDeadline,
  contractBillingBlockReason,
  isAwaitingSignature,
  isSignatureExpired,
  isValidContractEmail,
  SIGNATURE_DEADLINE_HOURS,
} from "./status";

describe("canTransition — máquina de estados do contrato (§15)", () => {
  it("permite as transições esperadas do fluxo público", () => {
    expect(canTransition("DRAFT", "SENT")).toBe(true);
    expect(canTransition("SENT", "SIGNED")).toBe(true);
  });

  it("permite cancelar em qualquer estado não-terminal, inclusive já assinado", () => {
    expect(canTransition("DRAFT", "CANCELLED")).toBe(true);
    expect(canTransition("SENT", "CANCELLED")).toBe(true);
    expect(canTransition("SIGNED", "CANCELLED")).toBe(true);
  });

  it("bloqueia pular direto de DRAFT para SIGNED", () => {
    expect(canTransition("DRAFT", "SIGNED")).toBe(false);
  });

  it("nunca desfaz uma assinatura já registrada", () => {
    expect(canTransition("SIGNED", "SENT")).toBe(false);
    expect(canTransition("SIGNED", "DRAFT")).toBe(false);
  });

  it("estados terminais não permitem nenhuma transição", () => {
    expect(canTransition("CANCELLED", "DRAFT")).toBe(false);
    expect(canTransition("CANCELLED", "SENT")).toBe(false);
    expect(canTransition("CANCELLED", "SIGNED")).toBe(false);
  });

  it("não permite regressão de SENT para DRAFT", () => {
    expect(canTransition("SENT", "DRAFT")).toBe(false);
  });

  it("permite o cancelamento automático por expiração antes da assinatura", () => {
    expect(canTransition("DRAFT", "CANCELLED_BY_EXPIRATION")).toBe(true);
    expect(canTransition("SENT", "CANCELLED_BY_EXPIRATION")).toBe(true);
  });

  it("nunca expira um contrato já assinado", () => {
    expect(canTransition("SIGNED", "CANCELLED_BY_EXPIRATION")).toBe(false);
  });

  it("contrato expirado é terminal — o caminho é gerar um novo", () => {
    expect(canTransition("CANCELLED_BY_EXPIRATION", "SENT")).toBe(false);
    expect(canTransition("CANCELLED_BY_EXPIRATION", "SIGNED")).toBe(false);
  });
});

describe("canBillContract — sem assinatura, sem cobrança", () => {
  it("libera a cobrança só com o contrato assinado", () => {
    expect(canBillContract("SIGNED")).toBe(true);
  });

  it("bloqueia em todos os demais estados", () => {
    expect(canBillContract("DRAFT")).toBe(false);
    expect(canBillContract("SENT")).toBe(false);
    expect(canBillContract("CANCELLED")).toBe(false);
    expect(canBillContract("CANCELLED_BY_EXPIRATION")).toBe(false);
  });

  it("explica o bloqueio e não inventa motivo quando está liberado", () => {
    expect(contractBillingBlockReason("SENT")).toMatch(/não foi assinado/i);
    expect(contractBillingBlockReason("CANCELLED_BY_EXPIRATION")).toMatch(
      /prazo/i,
    );
    expect(contractBillingBlockReason("SIGNED")).toBeNull();
  });
});

describe("prazo de assinatura", () => {
  it("são 48 horas a partir da geração", () => {
    const from = new Date("2026-07-28T10:00:00.000Z");
    expect(computeSignatureDeadline(from).toISOString()).toBe(
      "2026-07-30T10:00:00.000Z",
    );
    expect(SIGNATURE_DEADLINE_HOURS).toBe(48);
  });

  it("expira depois do prazo e não antes", () => {
    const deadline = new Date("2026-07-30T10:00:00.000Z");
    expect(
      isSignatureExpired(deadline, new Date("2026-07-30T09:59:00.000Z")),
    ).toBe(false);
    expect(
      isSignatureExpired(deadline, new Date("2026-07-30T10:01:00.000Z")),
    ).toBe(true);
  });

  it("contrato sem prazo (anterior à regra) nunca expira", () => {
    expect(isSignatureExpired(null)).toBe(false);
    expect(isSignatureExpired(undefined)).toBe(false);
  });

  it("aceita a data em ISO, como vem do DTO", () => {
    expect(
      isSignatureExpired(
        "2026-07-30T10:00:00.000Z",
        new Date("2026-07-31T00:00:00.000Z"),
      ),
    ).toBe(true);
  });

  it("só SENT está aguardando assinatura", () => {
    expect(isAwaitingSignature("SENT")).toBe(true);
    expect(isAwaitingSignature("DRAFT")).toBe(false);
    expect(isAwaitingSignature("SIGNED")).toBe(false);
  });
});

describe("isValidContractEmail — pré-requisito para gerar o contrato", () => {
  it("aceita e-mails normais", () => {
    expect(isValidContractEmail("cliente@empresa.com.br")).toBe(true);
    expect(isValidContractEmail("  cliente@empresa.com  ")).toBe(true);
  });

  it("recusa ausente, vazio ou só espaços", () => {
    expect(isValidContractEmail(null)).toBe(false);
    expect(isValidContractEmail(undefined)).toBe(false);
    expect(isValidContractEmail("")).toBe(false);
    expect(isValidContractEmail("   ")).toBe(false);
  });

  it("recusa formatos claramente errados", () => {
    expect(isValidContractEmail("cliente")).toBe(false);
    expect(isValidContractEmail("cliente@")).toBe(false);
    expect(isValidContractEmail("cliente@empresa")).toBe(false);
    expect(isValidContractEmail("cli ente@empresa.com")).toBe(false);
    expect(isValidContractEmail("a@b@c.com")).toBe(false);
  });
});
