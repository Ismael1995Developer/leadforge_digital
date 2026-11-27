import { describe, expect, it } from "vitest";
import {
  formatSignupPlanChoice,
  parseSignupPlanChoice,
  publicPlanCode,
  signupDestination,
} from "./destination";

describe("signupDestination (Feature-032.3)", () => {
  it("o Flow continua indo para /flow, com ou sem cookie", () => {
    expect(signupDestination("leadforge_flow")).toBe("/flow");
    expect(signupDestination("leadforge_flow", "plus.yearly")).toBe("/flow");
  });

  it("o Legispro vai para a contratação com plano e ciclo pré-selecionados", () => {
    expect(signupDestination("erp_juridico", "plus.yearly")).toBe(
      "/conta/plano?produto=erp_juridico&plano=plus&ciclo=yearly",
    );
  });

  it("sem cookie, ou com cookie inválido, vai para a contratação sem pré-seleção", () => {
    for (const cookie of [
      undefined,
      null,
      "",
      "x",
      "plus",
      "plus.yearly.x",
      "gold.monthly",
      "plus.weekly",
      "<script>.monthly",
      "plus.yearly&produto=x",
    ]) {
      expect(signupDestination("erp_juridico", cookie)).toBe(
        "/conta/plano?produto=erp_juridico",
      );
    }
  });

  it("ida e volta do cookie", () => {
    const choice = parseSignupPlanChoice("premium.monthly")!;
    expect(formatSignupPlanChoice(choice)).toBe("premium.monthly");
  });

  it("aceita basic como nome comercial do pacote free (033.B1)", () => {
    expect(parseSignupPlanChoice("basic.monthly")).toEqual({
      plano: "free",
      ciclo: "monthly",
    });
    expect(parseSignupPlanChoice("basic.yearly")).toEqual({
      plano: "free",
      ciclo: "yearly",
    });
    expect(parseSignupPlanChoice("basico.monthly")).toBeNull();
  });

  // Bug-044: o pacote `free` é o Basic pago; na URL ele sai como `basic`.
  it("na URL pública o Basic aparece como basic, nunca como free", () => {
    expect(publicPlanCode("free")).toBe("basic");
    expect(publicPlanCode("plus")).toBe("plus");
    expect(signupDestination("erp_juridico", "basic.monthly")).toBe(
      "/conta/plano?produto=erp_juridico&plano=basic&ciclo=monthly",
    );
    const roundTrip = parseSignupPlanChoice(
      `${publicPlanCode("free")}.monthly`,
    );
    expect(roundTrip).toEqual({ plano: "free", ciclo: "monthly" });
  });
});
