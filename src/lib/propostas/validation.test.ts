import { describe, it, expect } from "vitest";
import { z } from "zod";
import { createProposalFromQuoteSchema } from "./validation";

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
    // Mesmo padrão usado em src/app/api/machine/propostas/route.ts.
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
