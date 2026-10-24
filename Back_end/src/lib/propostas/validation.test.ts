import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  createProposalFromQuoteSchema,
  createProposalSchema,
  updateProposalSchema,
} from "./validation";

const BASE = { title: "Proposta de teste" };
const line = (overrides: Record<string, unknown> = {}) => ({
  kind: "service",
  refId: "svc-1",
  ...overrides,
});

const commercialTerms = {
  version: 2 as const,
  paymentMethods: {
    pix: { enabled: true, discountBps: 0 },
    creditCard: { enabled: true, maxInstallments: 6 },
    boleto: { enabled: false },
  },
};

describe("createProposalSchema/updateProposalSchema — itens (Fase 9)", () => {
  it("1 item passa", () => {
    const result = createProposalSchema.safeParse({
      ...BASE,
      items: [line()],
    });
    expect(result.success).toBe(true);
  });

  it("3 itens passam (recorrente + avulso misturados)", () => {
    const result = createProposalSchema.safeParse({
      ...BASE,
      items: [
        line({ refId: "meta-ads", billingType: "RECURRING" }),
        line({ refId: "social-media", billingType: "RECURRING" }),
        line({ refId: "setup", billingType: "ONE_TIME" }),
      ],
    });
    expect(result.success).toBe(true);
  });

  it("rejeita criação sem nenhum item", () => {
    const result = createProposalSchema.safeParse({ ...BASE, items: [] });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toEqual(["items"]);
    }
  });

  it("rejeita criação sem o campo items de todo", () => {
    expect(createProposalSchema.safeParse(BASE).success).toBe(false);
  });

  it("aceita quantity, price e description como overrides opcionais por linha", () => {
    const result = createProposalSchema.safeParse({
      ...BASE,
      items: [
        line({
          quantity: 3,
          price: 199.9,
          description: "Ajustado na negociação",
          billingType: "ONE_TIME",
        }),
      ],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.items?.[0].quantity).toBe(3);
      expect(result.data.items?.[0].price).toBe(199.9);
    }
  });

  it("rejeita kind inválido numa linha", () => {
    const result = createProposalSchema.safeParse({
      ...BASE,
      items: [line({ kind: "bundle" })],
    });
    expect(result.success).toBe(false);
  });

  it("rejeita preço negativo numa linha", () => {
    const result = createProposalSchema.safeParse({
      ...BASE,
      items: [line({ price: -10 })],
    });
    expect(result.success).toBe(false);
  });

  it("PATCH sem `items` não exige nada (outros campos mudam sozinhos, ex.: status)", () => {
    const result = updateProposalSchema.safeParse({ status: "SENT" });
    expect(result.success).toBe(true);
  });

  it("PATCH com `items` enviado vazio é rejeitado (não pode esvaziar a proposta)", () => {
    const result = updateProposalSchema.safeParse({ items: [] });
    expect(result.success).toBe(false);
  });

  it("PATCH pode substituir por uma lista maior (3 itens)", () => {
    const result = updateProposalSchema.safeParse({
      items: [line({ refId: "a" }), line({ refId: "b" }), line({ refId: "c" })],
    });
    expect(result.success).toBe(true);
  });
});

describe("Proposal billing plan v2 — compatibilidade e coerência", () => {
  it("Proposal v1 antiga continua parseando sem nenhum campo novo", () => {
    expect(
      createProposalSchema.safeParse({ ...BASE, items: [line()] }).success,
    ).toBe(true);
  });

  it("aceita Proposal v2 somente com o conjunto completo", () => {
    const result = createProposalSchema.safeParse({
      ...BASE,
      items: [line()],
      billingPlanVersion: 2,
      contractTermMonths: 3,
      recurringCadenceMonths: 1,
      setupInstallmentCount: 3,
      setupInstallmentCadenceMonths: 1,
      commercialTermsSnapshot: commercialTerms,
    });
    expect(result.success).toBe(true);
  });

  it("rejeita Proposal v2 incompleta", () => {
    expect(
      createProposalSchema.safeParse({
        ...BASE,
        items: [line()],
        billingPlanVersion: 2,
        contractTermMonths: 3,
      }).success,
    ).toBe(false);
  });

  it("rejeita campos v2 sem billingPlanVersion = 2", () => {
    expect(
      createProposalSchema.safeParse({
        ...BASE,
        items: [line()],
        contractTermMonths: 3,
      }).success,
    ).toBe(false);
  });

  it("PATCH parcial permite alterar um campo de uma v2 existente", () => {
    expect(
      updateProposalSchema.safeParse({ contractTermMonths: 6 }).success,
    ).toBe(true);
  });
});

describe("createProposalFromQuoteSchema — compartilhado entre painel e machine", () => {
  it("aceita o payload mínimo (título + sim, sem dealId)", () => {
    const result = createProposalFromQuoteSchema.safeParse({
      title: "Proposta X",
      sim: {},
    });
    expect(result.success).toBe(true);
  });

  it("aceita dealId opcional", () => {
    const result = createProposalFromQuoteSchema.safeParse({
      title: "Proposta X",
      dealId: "deal-1",
      sim: {},
    });
    expect(result.success).toBe(true);
  });

  it("rejeita título ausente ou curto demais", () => {
    expect(createProposalFromQuoteSchema.safeParse({ sim: {} }).success).toBe(
      false,
    );
    expect(
      createProposalFromQuoteSchema.safeParse({ title: "A", sim: {} }).success,
    ).toBe(false);
  });

  it("rejeita dealId acima de 40 caracteres", () => {
    const result = createProposalFromQuoteSchema.safeParse({
      title: "Proposta X",
      dealId: "d".repeat(41),
      sim: {},
    });
    expect(result.success).toBe(false);
  });

  it("rejeita quando sim está ausente", () => {
    const result = createProposalFromQuoteSchema.safeParse({
      title: "Proposta X",
    });
    expect(result.success).toBe(false);
  });

  it("extensão da rota de máquina (.extend com space) preserva as regras base", () => {
    // Mesmo padrão usado em Front_End/src/app/api/machine/propostas/route.ts.
    const machineSchema = createProposalFromQuoteSchema.extend({
      space: z.string(),
    });
    expect(
      machineSchema.safeParse({ title: "A", sim: {}, space: "marketing" })
        .success,
    ).toBe(false); // título curto continua rejeitado
    expect(
      machineSchema.safeParse({ title: "Proposta X", sim: {} }).success,
    ).toBe(false); // space é obrigatório na extensão
    expect(
      machineSchema.safeParse({
        title: "Proposta X",
        sim: {},
        space: "marketing",
      }).success,
    ).toBe(true);
  });
});
