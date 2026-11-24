import { describe, expect, it } from "vitest";
import { daysSinceLogin, parseLegisproFacts, usageItems } from "./facts";

const ok = {
  members: 2,
  lastLoginAt: "2026-11-20T10:00:00.000Z",
  clients: 3,
  processes: 5,
  importsCompleted: 1,
  oabConfigured: true,
  officeContactFilled: false,
  ageDays: 10,
};

describe("parseLegisproFacts", () => {
  it("aceita fatos válidos e descarta campos extras", () => {
    const parsed = parseLegisproFacts({ ...ok, clientName: "João" });
    expect(parsed).toEqual(ok);
    expect(parsed).not.toHaveProperty("clientName");
  });
  it("aceita nunca ter entrado", () => {
    expect(parseLegisproFacts({ ...ok, lastLoginAt: null })?.lastLoginAt).toBe(
      null,
    );
  });
  it("recusa tipo errado, negativo, fracionário e data inválida", () => {
    expect(parseLegisproFacts({ ...ok, clients: "3" })).toBeNull();
    expect(parseLegisproFacts({ ...ok, clients: -1 })).toBeNull();
    expect(parseLegisproFacts({ ...ok, clients: 1.5 })).toBeNull();
    expect(parseLegisproFacts({ ...ok, lastLoginAt: "ontem" })).toBeNull();
    expect(parseLegisproFacts({ ...ok, oabConfigured: "sim" })).toBeNull();
    expect(parseLegisproFacts(null)).toBeNull();
  });
});

describe("regras puras", () => {
  it("dias desde o login", () => {
    expect(daysSinceLogin(ok, new Date("2026-11-24T10:00:00Z"))).toBe(4);
    expect(daysSinceLogin({ lastLoginAt: null }, new Date())).toBeNull();
  });
  it("itens de uso", () => {
    expect(usageItems(parseLegisproFacts(ok)!)).toBe(8);
  });
});
