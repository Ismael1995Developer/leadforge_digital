/**
 * Regras puras do encerramento (2D): prazos em dias úteis (com feriado e
 * exceção da empresa), saneamento de texto livre e estado dos links.
 */

import { describe, expect, it } from "vitest";
import { BadRequestError } from "@backend/lib/api";
import {
  businessDeadline,
  closureTokenState,
  CONFIRMATION_WINDOW_BUSINESS_DAYS,
  FEEDBACK_TOKEN_TTL_MS,
  feedbackTokenState,
  normalizeContestReason,
  normalizeFeedback,
  normalizeManagerJustification,
  REOPEN_SLA_BUSINESS_DAYS,
  sanitizeFreeText,
  type TicketCalendar,
} from "./closure";

const CAL: TicketCalendar = {
  window: {
    businessDays: [1, 2, 3, 4, 5],
    businessStart: "08:00",
    businessEnd: "18:00",
    timezone: "America/Sao_Paulo",
  },
  exceptions: [],
};

/** São Paulo sem horário de verão: local = UTC-3. */
const sp = (isoLocal: string) => new Date(`${isoLocal}:00-03:00`);

describe("prazos em dias úteis", () => {
  it("janela de confirmação = 2 dias úteis, pulando fim de semana e feriado nacional", () => {
    // Qui 08/10/2026 10:00 → sex 09 (1) → [sáb, dom, seg 12/10 feriado] → ter 13 (2)
    const due = businessDeadline(
      sp("2026-10-08T10:00"),
      CONFIRMATION_WINDOW_BUSINESS_DAYS,
      CAL,
    );
    expect(due?.toISOString()).toBe(sp("2026-10-13T10:00").toISOString());
  });

  it("SLA da reabertura = 1 dia útil, respeitando feriado", () => {
    const due = businessDeadline(
      sp("2026-10-09T15:00"),
      REOPEN_SLA_BUSINESS_DAYS,
      CAL,
    );
    expect(due?.toISOString()).toBe(sp("2026-10-13T15:00").toISOString());
  });

  it("exceção CLOSED da empresa também empurra o prazo", () => {
    const due = businessDeadline(sp("2026-10-08T10:00"), 2, {
      ...CAL,
      exceptions: [{ date: "2026-10-13", kind: "CLOSED" }],
    });
    expect(due?.toISOString()).toBe(sp("2026-10-14T10:00").toISOString());
  });

  it("calendário sem dia útil alcançável → null (prazo nunca inventado)", () => {
    const start = Date.UTC(2026, 9, 1);
    const exceptions = Array.from({ length: 800 }, (_, i) => ({
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      kind: "CLOSED" as const,
    }));
    expect(
      businessDeadline(sp("2026-10-08T10:00"), 2, { ...CAL, exceptions }),
    ).toBeNull();
  });
});

describe("texto livre", () => {
  it("remove caracteres de controle e normaliza CRLF (nada vira cabeçalho)", () => {
    expect(sanitizeFreeText("  linha 1\r\nlinha 2\rfim\u0007\u0000  ")).toBe(
      "linha 1\nlinha 2\nfim",
    );
  });

  it("guarda HTML como texto — o escape é de quem exibe", () => {
    expect(normalizeContestReason("<script>alert(1)</script>")).toBe(
      "<script>alert(1)</script>",
    );
  });

  it("contestação exige motivo (mínimo 5) e tem teto", () => {
    expect(() => normalizeContestReason("")).toThrow(BadRequestError);
    expect(() => normalizeContestReason("  ab \r\n ")).toThrow(BadRequestError);
    expect(() => normalizeContestReason("x".repeat(1001))).toThrow(
      BadRequestError,
    );
    expect(normalizeContestReason("  Faltou o relatório.  ")).toBe(
      "Faltou o relatório.",
    );
  });

  it("encerramento pelo gestor exige justificativa", () => {
    expect(() => normalizeManagerJustification(null)).toThrow(BadRequestError);
    expect(
      normalizeManagerJustification("Cliente confirmou por telefone"),
    ).toBe("Cliente confirmou por telefone");
  });

  it("avaliação: nota inteira 1–5, comentário opcional", () => {
    expect(normalizeFeedback({ rating: 5 })).toEqual({
      rating: 5,
      comment: null,
    });
    expect(normalizeFeedback({ rating: 3, comment: " ok \r\n" })).toEqual({
      rating: 3,
      comment: "ok",
    });
    for (const rating of [0, 6, 2.5, Number.NaN]) {
      expect(() => normalizeFeedback({ rating })).toThrow(BadRequestError);
    }
    expect(() =>
      normalizeFeedback({ rating: 4, comment: "x".repeat(1001) }),
    ).toThrow(BadRequestError);
  });
});

describe("estado do link de confirmação", () => {
  const now = sp("2026-10-10T10:00");
  const future = sp("2026-10-13T10:00");
  const past = sp("2026-10-09T10:00");

  it("válido só aguardando, com o chamado RESOLVED e dentro do prazo", () => {
    expect(
      closureTokenState(
        { status: "AWAITING_REQUESTER", deadlineAt: future },
        "RESOLVED",
        now,
      ),
    ).toBe("VALID");
  });

  it("prazo vencido → EXPIRED (contestação fora do prazo não passa)", () => {
    expect(
      closureTokenState(
        { status: "AWAITING_REQUESTER", deadlineAt: past },
        "RESOLVED",
        now,
      ),
    ).toBe("EXPIRED");
    expect(
      closureTokenState(
        { status: "AWAITING_REQUESTER", deadlineAt: now },
        "RESOLVED",
        now,
      ),
    ).toBe("EXPIRED");
  });

  it("respondido, encerrado e substituído nunca voltam a valer", () => {
    for (const status of ["ACCEPTED", "CONTESTED"] as const) {
      expect(
        closureTokenState({ status, deadlineAt: future }, "RESOLVED", now),
      ).toBe("ANSWERED");
    }
    for (const status of ["AUTO_CLOSED", "MANAGER_CLOSED"] as const) {
      expect(
        closureTokenState({ status, deadlineAt: future }, "CLOSED", now),
      ).toBe("CLOSED");
    }
    expect(
      closureTokenState(
        { status: "SUPERSEDED", deadlineAt: future },
        "RESOLVED",
        now,
      ),
    ).toBe("SUPERSEDED");
  });

  it("chamado que saiu de RESOLVED invalida o link aguardando", () => {
    expect(
      closureTokenState(
        { status: "AWAITING_REQUESTER", deadlineAt: future },
        "IN_PROGRESS",
        now,
      ),
    ).toBe("SUPERSEDED");
  });
});

describe("estado do link de avaliação", () => {
  const closedAt = sp("2026-10-10T10:00");
  const now = sp("2026-10-11T10:00");

  it("válido enquanto o chamado segue fechado por ESTE ciclo", () => {
    expect(
      feedbackTokenState(
        { closedAt, feedbackAt: null, feedbackTokenIssuedAt: closedAt },
        { status: "CLOSED", closedAt },
        now,
      ),
    ).toBe("VALID");
  });

  it("uma avaliação por ciclo", () => {
    expect(
      feedbackTokenState(
        { closedAt, feedbackAt: now, feedbackTokenIssuedAt: closedAt },
        { status: "CLOSED", closedAt },
        now,
      ),
    ).toBe("ALREADY_SENT");
  });

  it("chamado reaberto ou fechado por outro ciclo → indisponível", () => {
    expect(
      feedbackTokenState(
        { closedAt, feedbackAt: null, feedbackTokenIssuedAt: closedAt },
        { status: "IN_PROGRESS", closedAt: null },
        now,
      ),
    ).toBe("UNAVAILABLE");
    expect(
      feedbackTokenState(
        { closedAt, feedbackAt: null, feedbackTokenIssuedAt: closedAt },
        { status: "CLOSED", closedAt: sp("2026-10-20T10:00") },
        now,
      ),
    ).toBe("UNAVAILABLE");
  });

  it("expira depois da validade", () => {
    expect(
      feedbackTokenState(
        { closedAt, feedbackAt: null, feedbackTokenIssuedAt: closedAt },
        { status: "CLOSED", closedAt },
        new Date(closedAt.getTime() + FEEDBACK_TOKEN_TTL_MS + 1),
      ),
    ).toBe("EXPIRED");
  });
});
