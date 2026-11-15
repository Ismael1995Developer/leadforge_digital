import { describe, expect, it } from "vitest";

import { maskEmail } from "./masks";

describe("maskEmail", () => {
  it("mostra só o começo do usuário", () => {
    expect(maskEmail("ismael@gmail.com")).toBe("is***@gmail.com");
    expect(maskEmail("  a@x.com ")).toBe("a***@x.com");
  });
  it("não vaza quando não é e-mail", () => {
    expect(maskEmail("semarroba")).toBe("***");
    expect(maskEmail("")).toBe("");
  });
});
