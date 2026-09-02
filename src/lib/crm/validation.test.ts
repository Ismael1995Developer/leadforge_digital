import { describe, expect, it } from "vitest";
import { markDealLostSchema } from "./validation";

describe("markDealLostSchema — PR 8, item 6 (Marcar como perdido exige motivo)", () => {
  it("rejeita corpo vazio (sem lossReasonId)", () => {
    const result = markDealLostSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it("rejeita lossReasonId em branco", () => {
    const result = markDealLostSchema.safeParse({ lossReasonId: "" });
    expect(result.success).toBe(false);
  });

  it("aceita lossReasonId preenchido", () => {
    const result = markDealLostSchema.safeParse({ lossReasonId: "cat_123" });
    expect(result.success).toBe(true);
  });
});
