import { describe, expect, it } from "vitest";
import { CUSTOMER_LIFECYCLE_STATES } from "@backend/lib/ciclo-vida/types";
import {
  BASELINE_EXTERNAL_STATE,
  actionToReach,
  appliedExternalState,
  buildBoltenOffPeriods,
  decideBoltenAction,
  desiredExternalState,
  staleForeignPendingReason,
  type BoltenActionDecision,
  type BoltenExternalState,
  type BoltenProjectActionKind,
} from "./status";

const LINK = { integrationId: "int-1", externalProjectId: "proj-A" };
const pendingOf = (
  action: BoltenProjectActionKind,
  externalProjectId = LINK.externalProjectId,
) => ({ action, externalProjectId });

const NOTHING: BoltenActionDecision = { cancel: null, create: null };

describe("desiredExternalState", () => {
  it("SUSPENSO e CANCELADO pedem o projeto desligado", () => {
    expect(desiredExternalState("SUSPENDED")).toBe("OFF");
    expect(desiredExternalState("CANCELLED")).toBe("OFF");
  });

  it("todo estado com acesso pede o projeto ligado", () => {
    for (const state of [
      "TRIAL",
      "AWAITING_PAYMENT",
      "ACTIVE",
      "GRACE_PERIOD",
      "READ_ONLY",
    ] as const) {
      expect(desiredExternalState(state)).toBe("ON");
    }
  });

  it("cobre TODOS os estados do ciclo — estado novo não fica sem decisão", () => {
    for (const state of CUSTOMER_LIFECYCLE_STATES) {
      expect(["ON", "OFF"]).toContain(desiredExternalState(state));
    }
  });

  it("fora do ciclo não há estado desejado", () => {
    expect(desiredExternalState(null)).toBeNull();
  });
});

describe("appliedExternalState", () => {
  it("sem ação confirmada vale a premissa documentada: ligado", () => {
    expect(BASELINE_EXTERNAL_STATE).toBe("ON");
    expect(appliedExternalState(null)).toBe("ON");
  });

  it("a última ação confirmada define o estado", () => {
    expect(appliedExternalState("DEACTIVATE_PROJECT")).toBe("OFF");
    expect(appliedExternalState("REACTIVATE_PROJECT")).toBe("ON");
  });
});

describe("actionToReach", () => {
  it("só pede ação quando há divergência", () => {
    expect(actionToReach("ON", "ON")).toBeNull();
    expect(actionToReach("OFF", "OFF")).toBeNull();
    expect(actionToReach("OFF", "ON")).toBe("DEACTIVATE_PROJECT");
    expect(actionToReach("ON", "OFF")).toBe("REACTIVATE_PROJECT");
  });
});

describe("decideBoltenAction — cenários do fluxo", () => {
  it("suspensão de cliente vinculado abre DEACTIVATE", () => {
    expect(
      decideBoltenAction({
        desired: "OFF",
        link: LINK,
        lastApplied: null,
        pending: null,
      }),
    ).toEqual({ cancel: null, create: "DEACTIVATE_PROJECT" });
  });

  it("1. DEACTIVATE pendente e o cliente paga antes: cancela a velha e NÃO cria REACTIVATE", () => {
    expect(
      decideBoltenAction({
        desired: "ON",
        link: LINK,
        lastApplied: null, // nada foi desativado
        pending: pendingOf("DEACTIVATE_PROJECT"),
      }),
    ).toEqual({ cancel: "SYSTEM_STALE", create: null });
  });

  it("2. DEACTIVATE aplicado e o cliente paga: abre REACTIVATE", () => {
    expect(
      decideBoltenAction({
        desired: "ON",
        link: LINK,
        lastApplied: "DEACTIVATE_PROJECT",
        pending: null,
      }),
    ).toEqual({ cancel: null, create: "REACTIVATE_PROJECT" });
  });

  it("3. REACTIVATE pendente e o cliente volta a ficar inadimplente: cancela e NÃO cria DEACTIVATE (já está desligado)", () => {
    expect(
      decideBoltenAction({
        desired: "OFF",
        link: LINK,
        lastApplied: "DEACTIVATE_PROJECT",
        pending: pendingOf("REACTIVATE_PROJECT"),
      }),
    ).toEqual({ cancel: "SYSTEM_STALE", create: null });
  });

  it("4. ação necessária que sumiu (cancelada por fora) é recriada", () => {
    expect(
      decideBoltenAction({
        desired: "OFF",
        link: LINK,
        lastApplied: null,
        pending: null, // alguém cancelou; a divergência continua
      }),
    ).toEqual({ cancel: null, create: "DEACTIVATE_PROJECT" });
    expect(
      decideBoltenAction({
        desired: "ON",
        link: LINK,
        lastApplied: "DEACTIVATE_PROJECT",
        pending: null,
      }),
    ).toEqual({ cancel: null, create: "REACTIVATE_PROJECT" });
  });

  it("ação pendente que continua necessária fica como está (idempotente)", () => {
    expect(
      decideBoltenAction({
        desired: "OFF",
        link: LINK,
        lastApplied: null,
        pending: pendingOf("DEACTIVATE_PROJECT"),
      }),
    ).toEqual(NOTHING);
    expect(
      decideBoltenAction({
        desired: "ON",
        link: LINK,
        lastApplied: "DEACTIVATE_PROJECT",
        pending: pendingOf("REACTIVATE_PROJECT"),
      }),
    ).toEqual(NOTHING);
  });

  it("reativado e suspenso de novo: abre novo DEACTIVATE", () => {
    expect(
      decideBoltenAction({
        desired: "OFF",
        link: LINK,
        lastApplied: "REACTIVATE_PROJECT",
        pending: null,
      }),
    ).toEqual({ cancel: null, create: "DEACTIVATE_PROJECT" });
  });

  it("cliente ativo, projeto ligado, sem pendência: nada a fazer", () => {
    expect(
      decideBoltenAction({
        desired: "ON",
        link: LINK,
        lastApplied: null,
        pending: null,
      }),
    ).toEqual(NOTHING);
  });
});

describe("decideBoltenAction — vínculo", () => {
  it("cliente sem projeto vinculado nunca gera ação", () => {
    for (const desired of ["ON", "OFF", null] as const) {
      expect(
        decideBoltenAction({
          desired,
          link: null,
          lastApplied: null,
          pending: null,
        }),
      ).toEqual(NOTHING);
    }
  });

  it("vínculo removido cancela a pendência (LINK_REMOVED) e não cria outra", () => {
    expect(
      decideBoltenAction({
        desired: "OFF",
        link: null,
        lastApplied: null,
        pending: pendingOf("DEACTIVATE_PROJECT"),
      }),
    ).toEqual({ cancel: "LINK_REMOVED", create: null });
  });

  it("projeto trocado: cancela a pendência do antigo e abre a do novo, se ainda preciso", () => {
    expect(
      decideBoltenAction({
        desired: "OFF",
        link: { integrationId: "int-1", externalProjectId: "proj-B" },
        lastApplied: null, // histórico do projeto NOVO
        pending: pendingOf("DEACTIVATE_PROJECT", "proj-A"),
      }),
    ).toEqual({ cancel: "PROJECT_CHANGED", create: "DEACTIVATE_PROJECT" });
  });

  it("projeto trocado e o novo já está no estado desejado: só cancela", () => {
    expect(
      decideBoltenAction({
        desired: "ON",
        link: { integrationId: "int-1", externalProjectId: "proj-B" },
        lastApplied: null,
        pending: pendingOf("REACTIVATE_PROJECT", "proj-A"),
      }),
    ).toEqual({ cancel: "PROJECT_CHANGED", create: null });
  });

  it("o estado aplicado é do PROJETO atual: projeto novo recomeça da premissa", () => {
    // O cliente tinha o projeto A desligado; passou para o B (sem histórico).
    expect(
      decideBoltenAction({
        desired: "ON",
        link: { integrationId: "int-1", externalProjectId: "proj-B" },
        lastApplied: null,
        pending: null,
      }),
    ).toEqual(NOTHING);
  });

  it("mesmo id de integração com outro projeto ainda é troca de projeto", () => {
    // ClientIntegration é reaproveitada: o id da integração não muda.
    const decision = decideBoltenAction({
      desired: "OFF",
      link: { integrationId: "int-1", externalProjectId: "proj-B" },
      lastApplied: null,
      pending: pendingOf("DEACTIVATE_PROJECT", "proj-A"),
    });
    expect(decision.cancel).toBe("PROJECT_CHANGED");
  });
});

describe("decideBoltenAction — fora do ciclo", () => {
  it("cliente que saiu do ciclo tem a pendência cancelada e nada criado", () => {
    expect(
      decideBoltenAction({
        desired: null,
        link: LINK,
        lastApplied: null,
        pending: pendingOf("DEACTIVATE_PROJECT"),
      }),
    ).toEqual({ cancel: "SYSTEM_STALE", create: null });
    expect(
      decideBoltenAction({
        desired: null,
        link: LINK,
        lastApplied: "DEACTIVATE_PROJECT",
        pending: null,
      }),
    ).toEqual(NOTHING);
  });
});

describe("invariante: desejado ≠ aplicado ⇔ exatamente uma pendência correta", () => {
  const STATES: BoltenExternalState[] = ["ON", "OFF"];
  const LAST: (BoltenProjectActionKind | null)[] = [
    null,
    "DEACTIVATE_PROJECT",
    "REACTIVATE_PROJECT",
  ];
  const PENDING: (BoltenProjectActionKind | null)[] = [
    null,
    "DEACTIVATE_PROJECT",
    "REACTIVATE_PROJECT",
  ];

  it("vale para toda combinação de desejado × aplicado × pendente", () => {
    for (const desired of STATES) {
      for (const lastApplied of LAST) {
        for (const pendingAction of PENDING) {
          const pending = pendingAction ? pendingOf(pendingAction) : null;
          const decision = decideBoltenAction({
            desired,
            link: LINK,
            lastApplied,
            pending,
          });
          // Fila depois de aplicar a decisão.
          const after = decision.create
            ? decision.create
            : decision.cancel
              ? null
              : pendingAction;
          const needed = actionToReach(
            desired,
            appliedExternalState(lastApplied),
          );
          expect(
            after,
            `desired=${desired} last=${lastApplied} pending=${pendingAction}`,
          ).toBe(needed);
          // Nunca cria por cima de uma pendência viva.
          if (decision.create && pending)
            expect(decision.cancel).not.toBeNull();
        }
      }
    }
  });

  it("aplicar a decisão duas vezes não muda mais nada (ponto fixo)", () => {
    for (const desired of STATES) {
      for (const lastApplied of LAST) {
        for (const pendingAction of PENDING) {
          const first = decideBoltenAction({
            desired,
            link: LINK,
            lastApplied,
            pending: pendingAction ? pendingOf(pendingAction) : null,
          });
          const afterFirst = first.create
            ? first.create
            : first.cancel
              ? null
              : pendingAction;
          expect(
            decideBoltenAction({
              desired,
              link: LINK,
              lastApplied,
              pending: afterFirst ? pendingOf(afterFirst) : null,
            }),
          ).toEqual(NOTHING);
        }
      }
    }
  });
});

describe("staleForeignPendingReason — pendência que o dono anterior deixou no projeto", () => {
  it("dono anterior ficou sem projeto: vínculo removido", () => {
    expect(staleForeignPendingReason(false)).toBe("LINK_REMOVED");
  });

  it("dono anterior passou a apontar para outro projeto: projeto trocado", () => {
    expect(staleForeignPendingReason(true)).toBe("PROJECT_CHANGED");
  });
});

describe("buildBoltenOffPeriods — histórico para o custo (4D.2)", () => {
  const at = (day: string) => new Date(`${day}T15:00:00Z`);

  it("DEACTIVATE.appliedAt abre o período; REACTIVATE.appliedAt fecha", () => {
    expect(
      buildBoltenOffPeriods([
        {
          externalProjectId: "A",
          action: "DEACTIVATE_PROJECT",
          appliedAt: at("2026-10-10"),
        },
        {
          externalProjectId: "A",
          action: "REACTIVATE_PROJECT",
          appliedAt: at("2026-10-20"),
        },
      ]),
    ).toEqual([
      {
        externalProjectId: "A",
        offFrom: at("2026-10-10"),
        offUntil: at("2026-10-20"),
      },
    ]);
  });

  it("desativação sem reativação segue desligada (offUntil nulo)", () => {
    expect(
      buildBoltenOffPeriods([
        {
          externalProjectId: "A",
          action: "DEACTIVATE_PROJECT",
          appliedAt: at("2026-10-10"),
        },
      ]),
    ).toEqual([
      { externalProjectId: "A", offFrom: at("2026-10-10"), offUntil: null },
    ]);
  });

  it("vários ciclos e vários projetos, em qualquer ordem de entrada", () => {
    const periods = buildBoltenOffPeriods([
      {
        externalProjectId: "A",
        action: "REACTIVATE_PROJECT",
        appliedAt: at("2026-10-05"),
      },
      {
        externalProjectId: "B",
        action: "DEACTIVATE_PROJECT",
        appliedAt: at("2026-10-03"),
      },
      {
        externalProjectId: "A",
        action: "DEACTIVATE_PROJECT",
        appliedAt: at("2026-10-01"),
      },
      {
        externalProjectId: "A",
        action: "DEACTIVATE_PROJECT",
        appliedAt: at("2026-10-15"),
      },
    ]);
    expect(periods).toEqual([
      {
        externalProjectId: "A",
        offFrom: at("2026-10-01"),
        offUntil: at("2026-10-05"),
      },
      { externalProjectId: "B", offFrom: at("2026-10-03"), offUntil: null },
      { externalProjectId: "A", offFrom: at("2026-10-15"), offUntil: null },
    ]);
  });

  it("não inventa período: reativação solta e desativação repetida são ignoradas", () => {
    expect(
      buildBoltenOffPeriods([
        {
          externalProjectId: "A",
          action: "REACTIVATE_PROJECT",
          appliedAt: at("2026-10-01"),
        },
        {
          externalProjectId: "A",
          action: "DEACTIVATE_PROJECT",
          appliedAt: at("2026-10-05"),
        },
        {
          externalProjectId: "A",
          action: "DEACTIVATE_PROJECT",
          appliedAt: at("2026-10-08"),
        },
      ]),
    ).toEqual([
      { externalProjectId: "A", offFrom: at("2026-10-05"), offUntil: null },
    ]);
  });

  it("sem ações confirmadas não há período desligado", () => {
    expect(buildBoltenOffPeriods([])).toEqual([]);
  });
});
