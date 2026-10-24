import { describe, expect, it } from "vitest";
import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";
import { decideBoltenAction } from "@backend/lib/bolten-acoes/status";
import {
  appliedProviderState,
  buildProviderOffPeriods,
  decideProviderOperation,
  desiredProviderState,
  operationToReach,
} from "./status";
import { makeFixtureProviders } from "./testing/fakes";
import { BOLTEN_PROVIDER_DEFINITION } from "./registry";
import type { ProviderOperationKind } from "./types";

const f = makeFixtureProviders();
const BOUND = { externalRef: "acct-1" };

describe("desiredProviderState", () => {
  const cases: [CustomerLifecycleState | null, string | null][] = [
    [null, null],
    ["TRIAL", "ON"],
    ["ACTIVE", "ON"],
    ["GRACE_PERIOD", "ON"],
    ["AWAITING_PAYMENT", "KEEP"],
    ["READ_ONLY", "KEEP"],
    ["SUSPENDED", "OFF"],
    ["CANCELLED", "TERMINATED"],
  ];
  it.each(cases)("%s → %s (provider com CANCEL)", (lifecycle, expected) => {
    expect(desiredProviderState({ def: f.y, lifecycle })).toBe(expected);
  });

  it("CANCELLED sem CANCEL cai no fallback SUSPEND (decisão do dono)", () => {
    expect(desiredProviderState({ def: f.z, lifecycle: "CANCELLED" })).toBe(
      "OFF",
    );
  });

  it("CANCELLED sem CANCEL e sem fallback não pede nada", () => {
    expect(
      desiredProviderState({
        def: { capabilities: {}, cancelFallback: "NONE" },
        lifecycle: "CANCELLED",
      }),
    ).toBe("KEEP");
  });
});

describe("appliedProviderState", () => {
  const def = { boundBaseline: "ON" as const };
  it("sem vínculo a conta não existe, seja qual for o histórico", () => {
    expect(
      appliedProviderState({ def, bound: false, lastApplied: "SUSPEND" }),
    ).toBe("ABSENT");
  });
  it("vínculo sem ação aplicada vale a premissa (ligado)", () => {
    expect(appliedProviderState({ def, bound: true, lastApplied: null })).toBe(
      "ON",
    );
  });
  it.each<[ProviderOperationKind, string]>([
    ["PROVISION", "ON"],
    ["REACTIVATE", "ON"],
    ["SUSPEND", "OFF"],
    ["CANCEL", "TERMINATED"],
  ])("última aplicada %s → %s", (lastApplied, expected) => {
    expect(appliedProviderState({ def, bound: true, lastApplied })).toBe(
      expected,
    );
  });
});

describe("operationToReach", () => {
  it("ON a partir de ausente/encerrado só provisiona se for querido", () => {
    expect(
      operationToReach({
        desired: "ON",
        applied: "ABSENT",
        mayProvision: true,
      }),
    ).toBe("PROVISION");
    expect(
      operationToReach({
        desired: "ON",
        applied: "TERMINATED",
        mayProvision: true,
      }),
    ).toBe("PROVISION");
    expect(
      operationToReach({
        desired: "ON",
        applied: "ABSENT",
        mayProvision: false,
      }),
    ).toBeNull();
  });
  it("conta desligada volta por REACTIVATE, sem exigir 'querido'", () => {
    expect(
      operationToReach({ desired: "ON", applied: "OFF", mayProvision: false }),
    ).toBe("REACTIVATE");
  });
  it("OFF só suspende conta ligada; não suspende o que não existe", () => {
    expect(
      operationToReach({ desired: "OFF", applied: "ON", mayProvision: true }),
    ).toBe("SUSPEND");
    expect(
      operationToReach({
        desired: "OFF",
        applied: "ABSENT",
        mayProvision: true,
      }),
    ).toBeNull();
    expect(
      operationToReach({ desired: "OFF", applied: "OFF", mayProvision: true }),
    ).toBeNull();
  });
  it("TERMINATED cancela conta existente; encerrada/ausente não", () => {
    expect(
      operationToReach({
        desired: "TERMINATED",
        applied: "ON",
        mayProvision: true,
      }),
    ).toBe("CANCEL");
    expect(
      operationToReach({
        desired: "TERMINATED",
        applied: "OFF",
        mayProvision: true,
      }),
    ).toBe("CANCEL");
    expect(
      operationToReach({
        desired: "TERMINATED",
        applied: "TERMINATED",
        mayProvision: true,
      }),
    ).toBeNull();
    expect(
      operationToReach({
        desired: "TERMINATED",
        applied: "ABSENT",
        mayProvision: true,
      }),
    ).toBeNull();
  });
  it("KEEP nunca pede nada", () => {
    expect(
      operationToReach({
        desired: "KEEP",
        applied: "ABSENT",
        mayProvision: true,
      }),
    ).toBeNull();
  });
});

const decide = (
  over: Partial<Parameters<typeof decideProviderOperation>[0]> & {
    lifecycle: CustomerLifecycleState | null;
  },
) =>
  decideProviderOperation({
    def: f.y,
    binding: BOUND,
    lastApplied: null,
    pending: null,
    wanted: true,
    ...over,
  });

describe("decideProviderOperation — ciclo de vida", () => {
  it("TRIAL/ACTIVE sem conta e querido → PROVISION", () => {
    expect(decide({ lifecycle: "TRIAL", binding: null }).create).toBe(
      "PROVISION",
    );
    expect(decide({ lifecycle: "ACTIVE", binding: null }).create).toBe(
      "PROVISION",
    );
  });

  it("AWAITING_PAYMENT e READ_ONLY NÃO criam conta nova", () => {
    expect(
      decide({ lifecycle: "AWAITING_PAYMENT", binding: null }).create,
    ).toBeNull();
    expect(decide({ lifecycle: "READ_ONLY", binding: null }).create).toBeNull();
  });

  it("AWAITING_PAYMENT e READ_ONLY mantêm a conta ligada (nada a fazer)", () => {
    expect(decide({ lifecycle: "AWAITING_PAYMENT" }).create).toBeNull();
    expect(decide({ lifecycle: "READ_ONLY" }).create).toBeNull();
  });

  it("AWAITING_PAYMENT não religa conta desligada", () => {
    expect(
      decide({ lifecycle: "AWAITING_PAYMENT", lastApplied: "SUSPEND" }).create,
    ).toBeNull();
  });

  it("SUSPENDED suspende; ACTIVE de novo reativa; CANCELLED cancela", () => {
    expect(decide({ lifecycle: "SUSPENDED" }).create).toBe("SUSPEND");
    expect(decide({ lifecycle: "ACTIVE", lastApplied: "SUSPEND" }).create).toBe(
      "REACTIVATE",
    );
    expect(decide({ lifecycle: "CANCELLED" }).create).toBe("CANCEL");
  });

  it("estado já aplicado não gera operação (idempotente)", () => {
    expect(
      decide({ lifecycle: "SUSPENDED", lastApplied: "SUSPEND" }).create,
    ).toBeNull();
    expect(
      decide({ lifecycle: "ACTIVE", lastApplied: "REACTIVATE" }).create,
    ).toBeNull();
    expect(
      decide({ lifecycle: "CANCELLED", lastApplied: "CANCEL" }).create,
    ).toBeNull();
  });

  it("cliente querido volta a ser provisionado depois de CANCEL aplicado", () => {
    expect(decide({ lifecycle: "ACTIVE", lastApplied: "CANCEL" }).create).toBe(
      "PROVISION",
    );
  });

  it("provider não querido não ganha conta nova, mas conta existente segue o ciclo", () => {
    expect(
      decide({ lifecycle: "ACTIVE", binding: null, wanted: false }).create,
    ).toBeNull();
    expect(decide({ lifecycle: "SUSPENDED", wanted: false }).create).toBe(
      "SUSPEND",
    );
  });
});

describe("decideProviderOperation — execução por capability", () => {
  it("manual: a operação nasce MANUAL com a instrução do provider", () => {
    const d = decide({ def: f.x, lifecycle: "SUSPENDED" });
    expect(d).toMatchObject({ create: "SUSPEND", execution: "MANUAL" });
  });
  it("API: a operação nasce API", () => {
    expect(decide({ def: f.y, lifecycle: "SUSPENDED" })).toMatchObject({
      create: "SUSPEND",
      execution: "API",
    });
  });
  it("híbrido: PROVISION por API, SUSPEND manual", () => {
    expect(
      decide({ def: f.z, lifecycle: "ACTIVE", binding: null }),
    ).toMatchObject({
      create: "PROVISION",
      execution: "API",
    });
    expect(decide({ def: f.z, lifecycle: "SUSPENDED" })).toMatchObject({
      create: "SUSPEND",
      execution: "MANUAL",
    });
  });
  it("sem a capability: nenhuma operação e `unsupported` informado (cenário O)", () => {
    const semReativar: typeof f.x = {
      ...f.x,
      capabilities: { SUSPEND: "MANUAL" },
    };
    expect(
      decide({ def: semReativar, lifecycle: "ACTIVE", lastApplied: "SUSPEND" }),
    ).toEqual({
      cancel: null,
      create: null,
      execution: null,
      unsupported: "REACTIVATE",
    });
  });
  it("CANCELLED sem CANCEL suspende pelo fallback", () => {
    expect(decide({ def: f.z, lifecycle: "CANCELLED" }).create).toBe("SUSPEND");
  });
});

describe("decideProviderOperation — pendência", () => {
  it("pendência correta é mantida e nada novo nasce", () => {
    expect(
      decide({
        lifecycle: "SUSPENDED",
        pending: { kind: "SUSPEND", externalRef: BOUND.externalRef },
      }),
    ).toEqual({
      cancel: null,
      create: null,
      execution: null,
      unsupported: null,
    });
  });

  it("SUSPEND pendente e o cliente paga: cancela e NÃO cria REACTIVATE", () => {
    expect(
      decide({
        lifecycle: "ACTIVE",
        pending: { kind: "SUSPEND", externalRef: BOUND.externalRef },
      }),
    ).toMatchObject({ cancel: "SYSTEM_STALE", create: null });
  });

  it("SUSPEND aplicado e o cliente paga: REACTIVATE", () => {
    expect(decide({ lifecycle: "ACTIVE", lastApplied: "SUSPEND" }).create).toBe(
      "REACTIVATE",
    );
  });

  it("pendência trocada: cancela a velha e abre a certa", () => {
    expect(
      decide({
        lifecycle: "CANCELLED",
        pending: { kind: "SUSPEND", externalRef: BOUND.externalRef },
      }),
    ).toMatchObject({ cancel: "SYSTEM_STALE", create: "CANCEL" });
  });

  it("vínculo removido cancela a pendência (LINK_REMOVED)", () => {
    expect(
      decide({
        lifecycle: "SUSPENDED",
        binding: null,
        pending: { kind: "SUSPEND", externalRef: "acct-1" },
      }),
    ).toMatchObject({ cancel: "LINK_REMOVED", create: null });
  });

  it("conta trocada cancela a pendência da antiga (BINDING_CHANGED) e abre a nova", () => {
    expect(
      decide({
        lifecycle: "SUSPENDED",
        binding: { externalRef: "acct-2" },
        pending: { kind: "SUSPEND", externalRef: "acct-1" },
      }),
    ).toMatchObject({ cancel: "BINDING_CHANGED", create: "SUSPEND" });
  });

  it("PROVISION pendente sem conta continua válido; com conta é velho", () => {
    const pending = { kind: "PROVISION" as const, externalRef: null };
    expect(
      decide({ lifecycle: "ACTIVE", binding: null, pending }),
    ).toMatchObject({
      cancel: null,
      create: null,
    });
    expect(decide({ lifecycle: "ACTIVE", pending })).toMatchObject({
      cancel: "SYSTEM_STALE",
    });
  });

  it("PROVISION pendente depois de CANCEL aplicado (conta vinculada, mas encerrada) é válido — sem vai-e-volta", () => {
    const pending = { kind: "PROVISION" as const, externalRef: null };
    const first = decide({ lifecycle: "ACTIVE", lastApplied: "CANCEL" });
    expect(first).toMatchObject({ create: "PROVISION" });
    const second = decide({
      lifecycle: "ACTIVE",
      lastApplied: "CANCEL",
      pending,
    });
    expect(second).toEqual({
      cancel: null,
      create: null,
      execution: null,
      unsupported: null,
    });
  });

  it("cliente fora do ciclo cancela qualquer pendência e não cria nada", () => {
    expect(
      decide({
        lifecycle: null,
        pending: { kind: "SUSPEND", externalRef: BOUND.externalRef },
      }),
    ).toMatchObject({ cancel: "SYSTEM_STALE", create: null });
    expect(decide({ lifecycle: null })).toMatchObject({
      cancel: null,
      create: null,
    });
  });
});

describe("paridade com a fila legada do Bolten", () => {
  it("mesma decisão de decideBoltenAction para o perfil Bolten (vínculo existente)", () => {
    const states: (CustomerLifecycleState | null)[] = [
      null,
      "TRIAL",
      "ACTIVE",
      "GRACE_PERIOD",
      "SUSPENDED",
      "CANCELLED",
    ];
    // READ_ONLY e AWAITING_PAYMENT são exceções DELIBERADAS do 5A (KEEP) e
    // ficam fora da paridade; o Bolten legado não muda.
    for (const lifecycle of states) {
      for (const lastApplied of [
        null,
        "DEACTIVATE_PROJECT",
        "REACTIVATE_PROJECT",
      ] as const) {
        const legacy = decideBoltenAction({
          desired:
            lifecycle === null
              ? null
              : lifecycle === "SUSPENDED" || lifecycle === "CANCELLED"
                ? "OFF"
                : "ON",
          link: { integrationId: "i", externalProjectId: "p" },
          lastApplied,
          pending: null,
        });
        const mapped =
          lastApplied === "DEACTIVATE_PROJECT"
            ? "SUSPEND"
            : lastApplied === "REACTIVATE_PROJECT"
              ? "REACTIVATE"
              : null;
        const generic = decideProviderOperation({
          def: BOLTEN_PROVIDER_DEFINITION,
          lifecycle,
          binding: { externalRef: "p" },
          lastApplied: mapped,
          pending: null,
          wanted: true,
        });
        const expected =
          legacy.create === "DEACTIVATE_PROJECT"
            ? "SUSPEND"
            : legacy.create === "REACTIVATE_PROJECT"
              ? "REACTIVATE"
              : null;
        expect(generic.create ?? generic.unsupported).toBe(expected);
      }
    }
  });
});

describe("buildProviderOffPeriods", () => {
  const at = (d: number) => new Date(Date.UTC(2026, 9, d));
  it("SUSPEND abre e REACTIVATE fecha, por conta", () => {
    expect(
      buildProviderOffPeriods([
        { externalRef: "a", kind: "REACTIVATE", appliedAt: at(10) },
        { externalRef: "a", kind: "SUSPEND", appliedAt: at(5) },
        { externalRef: "b", kind: "SUSPEND", appliedAt: at(6) },
      ]),
    ).toEqual([
      { externalRef: "a", offFrom: at(5), offUntil: at(10) },
      { externalRef: "b", offFrom: at(6), offUntil: null },
    ]);
  });
  it("não inventa período: reativar sem suspender e suspender de novo", () => {
    expect(
      buildProviderOffPeriods([
        { externalRef: "a", kind: "REACTIVATE", appliedAt: at(1) },
        { externalRef: "a", kind: "SUSPEND", appliedAt: at(2) },
        { externalRef: "a", kind: "SUSPEND", appliedAt: at(3) },
      ]),
    ).toEqual([{ externalRef: "a", offFrom: at(2), offUntil: null }]);
  });
});
