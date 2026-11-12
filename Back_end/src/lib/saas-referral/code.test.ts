import { describe, expect, it } from "vitest";
import {
  commissionOf,
  generateReferralCode,
  normalizeReferralCode,
} from "./code";

describe("código de indicação", () => {
  it("gera código válido, de 8 caracteres e sem símbolos ambíguos", () => {
    for (let i = 0; i < 50; i++) {
      const c = generateReferralCode();
      expect(c).toHaveLength(8);
      expect(c).toMatch(/^[A-HJKMNP-Z2-9]+$/);
      expect(normalizeReferralCode(c)).toBe(c);
    }
  });
  it("normaliza caixa e espaços; rejeita formato inválido", () => {
    expect(normalizeReferralCode(" abcd2345 ")).toBe("ABCD2345");
    expect(normalizeReferralCode("ABCD234")).toBeNull();
    expect(normalizeReferralCode("ABCD23O5")).toBeNull();
    expect(normalizeReferralCode("ABCD2345'; --")).toBeNull();
    expect(normalizeReferralCode(42)).toBeNull();
  });
  it("comissão em pontos-base, arredondada", () => {
    expect(commissionOf(9900, 1000)).toBe(990);
    expect(commissionOf(9999, 333)).toBe(333);
    expect(commissionOf(0, 1000)).toBe(0);
    expect(commissionOf(9900, 0)).toBe(0);
    expect(commissionOf(-5, 1000)).toBe(0);
  });
});
