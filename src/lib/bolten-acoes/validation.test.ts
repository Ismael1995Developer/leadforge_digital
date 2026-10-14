import { describe, expect, it } from "vitest";
import {
  BOLTEN_NOTE_MAX_LENGTH,
  confirmBoltenActionSchema,
  sanitizeBoltenNote,
} from "./validation";

describe("sanitizeBoltenNote", () => {
  it("remove tags e caracteres de controle e apara espaços", () => {
    expect(sanitizeBoltenNote("  <script>x</script>ok\u0000\u0007 ")).toBe(
      "xok",
    );
  });

  it("mantém quebra de linha", () => {
    expect(sanitizeBoltenNote("a\nb")).toBe("a\nb");
  });
});

describe("confirmBoltenActionSchema", () => {
  it("aceita corpo vazio e nota nula", () => {
    expect(confirmBoltenActionSchema.parse({})).toEqual({ note: null });
    expect(confirmBoltenActionSchema.parse({ note: null }).note).toBeNull();
  });

  it("nota só de tags vira null", () => {
    expect(
      confirmBoltenActionSchema.parse({ note: "<b></b>  " }).note,
    ).toBeNull();
  });

  it("recusa nota acima do limite", () => {
    const note = "x".repeat(BOLTEN_NOTE_MAX_LENGTH + 1);
    expect(confirmBoltenActionSchema.safeParse({ note }).success).toBe(false);
  });

  it("recusa campos fora do contrato (tenantId, space, status)", () => {
    for (const extra of [
      { tenantId: "x" },
      { space: "y" },
      { status: "APPLIED" },
    ]) {
      expect(confirmBoltenActionSchema.safeParse(extra).success).toBe(false);
    }
  });

  it("exige data ISO com fuso", () => {
    expect(
      confirmBoltenActionSchema.safeParse({ appliedAt: "26/10/2026" }).success,
    ).toBe(false);
    expect(
      confirmBoltenActionSchema.safeParse({
        appliedAt: "2026-10-26T12:00:00.000Z",
      }).success,
    ).toBe(true);
  });
});
