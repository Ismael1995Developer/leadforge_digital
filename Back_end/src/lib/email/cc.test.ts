import { describe, expect, it } from "vitest";
import { BadRequestError } from "@backend/lib/api";
import {
  MAX_SPACE_EMAIL_CC,
  normalizeCcEmail,
  normalizeCcEmails,
  subtractToFromCc,
} from "./cc";

describe("normalizeCcEmail", () => {
  it("trim + lowercase", () => {
    expect(normalizeCcEmail("  Gestor@Empresa.COM ")).toBe(
      "gestor@empresa.com",
    );
  });

  it("vazio vira null", () => {
    expect(normalizeCcEmail("   ")).toBeNull();
  });

  it.each([
    "a@x.com\nBcc: v@y.com",
    "a@x.com\r\nBcc: v@y.com",
    "a@x.com%0aBcc:v@y.com",
    "a@x.com,b@y.com",
    "not-an-email",
  ])("rejeita %s", (raw) => {
    expect(() => normalizeCcEmail(raw)).toThrow(BadRequestError);
  });
});

describe("normalizeCcEmails", () => {
  it("deduplica dentro do limite de 2", () => {
    expect(normalizeCcEmails(["A@x.com", "a@x.com"])).toEqual(["a@x.com"]);
  });

  it(`rejeita mais de ${MAX_SPACE_EMAIL_CC}`, () => {
    expect(() => normalizeCcEmails(["a@x.com", "b@y.com", "c@z.com"])).toThrow(
      /máximo/i,
    );
  });

  it("array vazio é válido", () => {
    expect(normalizeCcEmails([])).toEqual([]);
    expect(normalizeCcEmails(null)).toEqual([]);
  });
});

describe("subtractToFromCc", () => {
  it("remove CC igual ao TO", () => {
    expect(
      subtractToFromCc(["equipe@x.com", "gestor@y.com"], ["Equipe@x.com"]),
    ).toEqual(["gestor@y.com"]);
  });
});
