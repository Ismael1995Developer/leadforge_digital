import { describe, expect, it } from "vitest";
import { analyticsPeriodQuerySchema } from "./validation";

describe("analyticsPeriodQuerySchema", () => {
  it("aceita um período válido", () => {
    const parsed = analyticsPeriodQuerySchema.safeParse({
      clientId: "client-1",
      startDate: "2026-09-01",
      endDate: "2026-09-30",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejeita clientId vazio", () => {
    const parsed = analyticsPeriodQuerySchema.safeParse({
      clientId: "",
      startDate: "2026-09-01",
      endDate: "2026-09-30",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejeita data em formato inválido", () => {
    const parsed = analyticsPeriodQuerySchema.safeParse({
      clientId: "client-1",
      startDate: "01/09/2026",
      endDate: "2026-09-30",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejeita startDate depois de endDate (período invertido)", () => {
    const parsed = analyticsPeriodQuerySchema.safeParse({
      clientId: "client-1",
      startDate: "2026-09-30",
      endDate: "2026-09-01",
    });
    expect(parsed.success).toBe(false);
  });

  it("aceita startDate igual a endDate (período de um dia só)", () => {
    const parsed = analyticsPeriodQuerySchema.safeParse({
      clientId: "client-1",
      startDate: "2026-09-15",
      endDate: "2026-09-15",
    });
    expect(parsed.success).toBe(true);
  });
});
