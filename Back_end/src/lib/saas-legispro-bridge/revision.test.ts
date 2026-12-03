/**
 * A5.6 — `syncedAt` como revisão do estado comercial (parte pura). A trava e a
 * gravação reais têm teste contra o banco em revision.integration.test.ts.
 */
import { describe, expect, it } from "vitest";
import { nextRevision, stateHash, type CommercialState } from "./revision";

const base: CommercialState = {
  modules: ["essencial", "processos"],
  limits: { users: 1, storageGb: 2, djenOabs: 1 },
  mode: "normal",
  access: "active",
};

describe("stateHash", () => {
  it("é o mesmo para o mesmo estado, qualquer que seja a ordem", () => {
    const shuffled: CommercialState = {
      ...base,
      modules: ["processos", "essencial"],
      limits: { djenOabs: 1, storageGb: 2, users: 1 },
    };
    expect(stateHash(shuffled)).toBe(stateHash(base));
  });

  it("muda quando muda módulo, cota, modo ou acesso", () => {
    const h = stateHash(base);
    expect(stateHash({ ...base, modules: ["essencial"] })).not.toBe(h);
    expect(
      stateHash({ ...base, limits: { ...base.limits, users: 2 } }),
    ).not.toBe(h);
    expect(stateHash({ ...base, mode: "read_only" })).not.toBe(h);
    expect(stateHash({ ...base, access: "awaiting_payment" })).not.toBe(h);
    expect(stateHash({ ...base, access: null })).not.toBe(h);
  });

  it("cota ausente e cota indefinida são o mesmo estado", () => {
    expect(
      stateHash({ ...base, limits: { ...base.limits, sijOabs: undefined } }),
    ).toBe(stateHash(base));
  });

  it("não vaza o estado: só o hash hexadecimal", () => {
    expect(stateHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("nextRevision", () => {
  const T = new Date("2026-12-03T12:00:00.000Z");

  it("primeira revisão é o instante atual", () => {
    expect(nextRevision(T, null)).toEqual(T);
  });

  it("revisão avança com o relógio", () => {
    const later = new Date(T.getTime() + 5_000);
    expect(nextRevision(later, T)).toEqual(later);
  });

  it("nunca repete nem volta: relógio atrasado ou igual vira anterior + 1ms", () => {
    expect(nextRevision(T, T).getTime()).toBe(T.getTime() + 1);
    const earlier = new Date(T.getTime() - 60_000);
    expect(nextRevision(earlier, T).getTime()).toBe(T.getTime() + 1);
  });
});
