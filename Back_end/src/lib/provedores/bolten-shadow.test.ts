import { describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { classifyBoltenShadow } from "./bolten-shadow";

const none = { cancel: null, create: null };

describe("classifyBoltenShadow", () => {
  it("decisões iguais = MATCH", () => {
    expect(
      classifyBoltenShadow({
        lifecycle: "SUSPENDED",
        appliedOff: false,
        legacyPending: null,
        legacy: { cancel: null, create: "SUSPEND" },
        framework: { cancel: null, create: "SUSPEND" },
      }),
    ).toBe("MATCH");
  });

  it("aguardando pagamento / somente leitura com projeto OFF: a legada religa, o framework mantém OFF", () => {
    for (const lifecycle of ["AWAITING_PAYMENT", "READ_ONLY"] as const) {
      // A legada ainda vai criar a reativação.
      expect(
        classifyBoltenShadow({
          lifecycle,
          appliedOff: true,
          legacyPending: null,
          legacy: { cancel: null, create: "REACTIVATE" },
          framework: none,
        }),
      ).toBe("KNOWN_KEEP_OFF");
      // A legada já criou e mantém; o framework a cancelaria.
      expect(
        classifyBoltenShadow({
          lifecycle,
          appliedOff: true,
          legacyPending: "REACTIVATE_PROJECT",
          legacy: none,
          framework: { cancel: "SYSTEM_STALE", create: null },
        }),
      ).toBe("KNOWN_KEEP_OFF");
    }
  });

  it("qualquer outra diferença é UNEXPLAINED (bloqueia o cutover)", () => {
    // Mesma diferença, mas com o cliente ATIVO: não é a decisão aprovada.
    expect(
      classifyBoltenShadow({
        lifecycle: "ACTIVE",
        appliedOff: true,
        legacyPending: null,
        legacy: { cancel: null, create: "REACTIVATE" },
        framework: none,
      }),
    ).toBe("UNEXPLAINED");
    // Projeto ligado em somente leitura: nada justifica diferença.
    expect(
      classifyBoltenShadow({
        lifecycle: "READ_ONLY",
        appliedOff: false,
        legacyPending: null,
        legacy: { cancel: null, create: "REACTIVATE" },
        framework: none,
      }),
    ).toBe("UNEXPLAINED");
    // O framework pediria algo que a legada não pede.
    expect(
      classifyBoltenShadow({
        lifecycle: "READ_ONLY",
        appliedOff: true,
        legacyPending: null,
        legacy: none,
        framework: { cancel: null, create: "SUSPEND" },
      }),
    ).toBe("UNEXPLAINED");
  });
});
