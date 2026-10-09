import { describe, expect, it } from "vitest";

import {
  PLANNING_APPROVAL_RESEND_COOLDOWN_MS,
  PLANNING_APPROVAL_SEND_IN_FLIGHT_MS,
  planningApprovalResendBlock,
  planningApprovalResendBlockedMessage,
} from "./planning-approval-rules";

const NOW = new Date("2026-10-09T15:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function ago(ms: number) {
  return new Date(NOW.getTime() - ms);
}

function last(
  overrides: Partial<
    NonNullable<Parameters<typeof planningApprovalResendBlock>[0]["last"]>
  > = {},
) {
  return {
    revision: 2,
    status: "PENDING" as const,
    requestedAt: ago(HOUR),
    email: "SENT" as const,
    ...overrides,
  };
}

describe("planningApprovalResendBlock — reenvio do planejamento ao Client", () => {
  it("primeiro envio: livre", () => {
    expect(
      planningApprovalResendBlock({ now: NOW, currentRevision: 1, last: null }),
    ).toBeNull();
  });

  it("mesma revisão enviada há 1 h e sem resposta: bloqueia até completar 24 h", () => {
    const block = planningApprovalResendBlock({
      now: NOW,
      currentRevision: 2,
      last: last(),
    });
    expect(block).toEqual({
      reason: "RECENTLY_SENT",
      availableAt: new Date(
        ago(HOUR).getTime() + PLANNING_APPROVAL_RESEND_COOLDOWN_MS,
      ),
    });
  });

  it("24 h depois do último envio: livre (e 1 ms antes, ainda não)", () => {
    expect(
      planningApprovalResendBlock({
        now: NOW,
        currentRevision: 2,
        last: last({ requestedAt: ago(PLANNING_APPROVAL_RESEND_COOLDOWN_MS) }),
      }),
    ).toBeNull();
    expect(
      planningApprovalResendBlock({
        now: NOW,
        currentRevision: 2,
        last: last({
          requestedAt: ago(PLANNING_APPROVAL_RESEND_COOLDOWN_MS - 1),
        }),
      }),
    ).not.toBeNull();
  });

  it("revisão nova (o planejamento mudou): livre na hora", () => {
    expect(
      planningApprovalResendBlock({
        now: NOW,
        currentRevision: 3,
        last: last({ requestedAt: ago(1000) }),
      }),
    ).toBeNull();
  });

  it("Client já respondeu (pediu ajustes ou aprovou): livre na hora", () => {
    for (const status of ["CHANGES_REQUESTED", "APPROVED"] as const) {
      expect(
        planningApprovalResendBlock({
          now: NOW,
          currentRevision: 2,
          last: last({ status }),
        }),
      ).toBeNull();
    }
  });

  it("e-mail anterior falhou: livre na hora", () => {
    expect(
      planningApprovalResendBlock({
        now: NOW,
        currentRevision: 2,
        last: last({ requestedAt: ago(1000), email: "FAILED" }),
      }),
    ).toBeNull();
  });

  it("envio ainda sem desfecho (duplo clique): bloqueia só pela janela do envio em curso", () => {
    expect(
      planningApprovalResendBlock({
        now: NOW,
        currentRevision: 2,
        last: last({ requestedAt: ago(1000), email: "UNKNOWN" }),
      }),
    ).toEqual({
      reason: "SENDING",
      availableAt: new Date(
        ago(1000).getTime() + PLANNING_APPROVAL_SEND_IN_FLIGHT_MS,
      ),
    });
    // Passada a janela sem desfecho, o envio se perdeu: não trava por 24 h.
    expect(
      planningApprovalResendBlock({
        now: NOW,
        currentRevision: 2,
        last: last({
          requestedAt: ago(PLANNING_APPROVAL_SEND_IN_FLIGHT_MS),
          email: "UNKNOWN",
        }),
      }),
    ).toBeNull();
  });
});

describe("planningApprovalResendBlockedMessage", () => {
  it("diz quanto falta em horas e que mudar o planejamento libera na hora", () => {
    const msg = planningApprovalResendBlockedMessage(
      {
        reason: "RECENTLY_SENT",
        availableAt: new Date(NOW.getTime() + 23 * HOUR + 1),
      },
      NOW,
    );
    expect(msg).toBe(
      "Este planejamento já foi enviado ao cliente nas últimas 24 horas. Um novo envio fica liberado em 24 horas. Se o planejamento mudar, a nova revisão pode ser enviada na hora.",
    );
  });

  it("perto de liberar fala em minutos; envio em curso pede para aguardar", () => {
    expect(
      planningApprovalResendBlockedMessage(
        {
          reason: "RECENTLY_SENT",
          availableAt: new Date(NOW.getTime() + 60_000),
        },
        NOW,
      ),
    ).toContain("liberado em 1 minuto.");
    expect(
      planningApprovalResendBlockedMessage(
        {
          reason: "SENDING",
          availableAt: new Date(NOW.getTime() + 4 * 60_000),
        },
        NOW,
      ),
    ).toBe(
      "O envio anterior deste planejamento ainda está em andamento. Aguarde 4 minutos antes de tentar de novo.",
    );
  });
});
