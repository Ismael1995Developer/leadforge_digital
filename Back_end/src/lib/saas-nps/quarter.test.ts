import { describe, expect, it } from "vitest";
import { npsCategory, npsScore, quarterOf } from "./quarter";

describe("pesquisa de satisfação: regras puras", () => {
  it("trimestre civil", () => {
    expect(quarterOf(new Date("2026-01-01T00:00:00Z"))).toBe("2026-Q1");
    expect(quarterOf(new Date("2026-03-31T23:59:59Z"))).toBe("2026-Q1");
    expect(quarterOf(new Date("2026-11-11T12:00:00Z"))).toBe("2026-Q4");
  });
  it("categorias nos limites", () => {
    expect(npsCategory(10)).toBe("promoter");
    expect(npsCategory(9)).toBe("promoter");
    expect(npsCategory(8)).toBe("passive");
    expect(npsCategory(7)).toBe("passive");
    expect(npsCategory(6)).toBe("detractor");
    expect(npsCategory(0)).toBe("detractor");
  });
  it("NPS: promotores menos detratores", () => {
    expect(npsScore([])).toBeNull();
    expect(npsScore([10, 9, 8, 3])).toBe(25);
    expect(npsScore([0, 1])).toBe(-100);
  });
});
