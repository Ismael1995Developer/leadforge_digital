import { describe, expect, it } from "vitest";
import {
  avgAndMedian,
  isOutsideSla,
  reopenSlaOutcome,
  startSlaOutcome,
  summarizeClosures,
  summarizeRatings,
  summarizeSla,
  type ClosureCycleFacts,
} from "./helpdesk-metrics";

const d = (iso: string) => new Date(iso);
const NOW = d("2026-09-20T12:00:00Z");

describe("startSlaOutcome — prazo congelado × início real", () => {
  const due = d("2026-09-10T12:00:00Z");

  it("início até o prazo cumpre; depois estoura", () => {
    expect(
      startSlaOutcome(
        { slaStartDueAt: due, startedAt: due, ended: false },
        NOW,
      ),
    ).toBe("MET");
    expect(
      startSlaOutcome(
        {
          slaStartDueAt: due,
          startedAt: d("2026-09-10T12:00:01Z"),
          ended: true,
        },
        NOW,
      ),
    ).toBe("BREACHED");
  });

  it("sem início: vencido se o prazo passou, em andamento se não", () => {
    expect(
      startSlaOutcome(
        { slaStartDueAt: due, startedAt: null, ended: false },
        NOW,
      ),
    ).toBe("OVERDUE");
    expect(
      startSlaOutcome(
        {
          slaStartDueAt: d("2026-09-25T12:00:00Z"),
          startedAt: null,
          ended: false,
        },
        NOW,
      ),
    ).toBe("RUNNING");
  });

  it("sem prazo registrado (legado) ou encerrado sem nunca iniciar não é medido", () => {
    expect(
      startSlaOutcome(
        { slaStartDueAt: null, startedAt: NOW, ended: false },
        NOW,
      ),
    ).toBe("NO_SLA");
    expect(
      startSlaOutcome(
        { slaStartDueAt: due, startedAt: null, ended: true },
        NOW,
      ),
    ).toBe("NO_SLA");
  });
});

describe("reopenSlaOutcome — regra do novo parecer", () => {
  const cycle = {
    reopenSlaDueAt: d("2026-09-15T18:00:00Z"),
    managerDecision: "CONFIRM_REOPEN",
  };

  it("cumprido quando o próximo pedido de confirmação sai até o prazo", () => {
    expect(reopenSlaOutcome(cycle, d("2026-09-15T18:00:00Z"), NOW)).toBe("MET");
    expect(reopenSlaOutcome(cycle, d("2026-09-16T09:00:00Z"), NOW)).toBe(
      "BREACHED",
    );
  });

  it("sem novo parecer: vencido ou em andamento; encerrado pelo gestor é separado", () => {
    expect(reopenSlaOutcome(cycle, null, NOW)).toBe("OVERDUE");
    expect(reopenSlaOutcome(cycle, null, d("2026-09-14T00:00:00Z"))).toBe(
      "RUNNING",
    );
    expect(
      reopenSlaOutcome({ ...cycle, managerDecision: "CLOSE" }, null, NOW),
    ).toBe("CLOSED_BY_MANAGER");
  });

  it("ciclo sem prazo de reabertura (calendário indisponível/legado) não vira número", () => {
    expect(
      reopenSlaOutcome(
        { reopenSlaDueAt: null, managerDecision: null },
        NOW,
        NOW,
      ),
    ).toBe("NO_SLA");
  });
});

describe("summarizeSla", () => {
  it("percentual só sobre o que foi medido; vencidos em aberto contam como fora", () => {
    const s = summarizeSla([
      "MET",
      "MET",
      "BREACHED",
      "OVERDUE",
      "RUNNING",
      "NO_SLA",
      "CLOSED_BY_MANAGER",
    ]);
    expect(s).toMatchObject({
      met: 2,
      breached: 1,
      overdue: 1,
      running: 1,
      noSla: 1,
      closedByManager: 1,
    });
    expect(s.metPercent).toBe(50);
  });

  it("nada medido → percentual indisponível (null), nunca 0% nem 100%", () => {
    expect(summarizeSla(["RUNNING", "NO_SLA"]).metPercent).toBeNull();
    expect(summarizeSla([]).metPercent).toBeNull();
  });

  it("isOutsideSla: só estourado e vencido", () => {
    expect(isOutsideSla("BREACHED")).toBe(true);
    expect(isOutsideSla("OVERDUE")).toBe(true);
    expect(isOutsideSla("RUNNING")).toBe(false);
    expect(isOutsideSla("CLOSED_BY_MANAGER")).toBe(false);
  });
});

describe("summarizeClosures", () => {
  const range = {
    gte: d("2026-09-01T00:00:00Z"),
    lt: d("2026-10-01T00:00:00Z"),
  };
  const base: ClosureCycleFacts = {
    closedAt: null,
    closureReason: null,
    respondedAt: null,
    contestReason: null,
    managerDecision: null,
    managerDecisionAt: null,
  };
  const inSep = d("2026-09-10T10:00:00Z");

  it("NO_REQUESTER_RESPONSE nunca conta como aceite nem entra no % de contestação", () => {
    const s = summarizeClosures(
      [
        { ...base, closedAt: inSep, closureReason: "NO_REQUESTER_RESPONSE" },
        { ...base, closedAt: inSep, closureReason: "NO_REQUESTER_RESPONSE" },
        {
          ...base,
          closedAt: inSep,
          closureReason: "REQUESTER_ACCEPTED",
          respondedAt: inSep,
        },
      ],
      range,
    );
    expect(s.accepted).toBe(1);
    expect(s.noResponse).toBe(2);
    expect(s.contestPercent).toBe(0);
  });

  it("contestação, decisão do gestor e reabertura confirmada contam pela data do fato", () => {
    const s = summarizeClosures(
      [
        {
          ...base,
          respondedAt: inSep,
          contestReason: "Continua com erro",
          managerDecision: "CONFIRM_REOPEN",
          managerDecisionAt: inSep,
        },
        {
          ...base,
          respondedAt: inSep,
          contestReason: "Não resolveu",
          managerDecision: "CLOSE",
          managerDecisionAt: inSep,
          closedAt: inSep,
          closureReason: "MANAGER_DECISION",
        },
        {
          ...base,
          closedAt: inSep,
          closureReason: "REQUESTER_ACCEPTED",
          respondedAt: inSep,
        },
        // Fora do período: não conta.
        {
          ...base,
          respondedAt: d("2026-08-31T23:59:59Z"),
          contestReason: "antigo",
        },
      ],
      range,
    );
    expect(s).toMatchObject({
      contested: 2,
      managerClosed: 1,
      managerConfirmedReopen: 1,
      accepted: 1,
    });
    expect(s.contestPercent).toBe(66.7);
  });

  it("sem respostas → % de contestação indisponível", () => {
    expect(summarizeClosures([], range).contestPercent).toBeNull();
  });
});

describe("summarizeRatings — avaliação ausente não é inferida", () => {
  it("ignora nulos e valores fora da escala, sem arredondar para dentro", () => {
    const r = summarizeRatings([5, 4, null, null, 0, 6, 3.5, 3]);
    expect(r.count).toBe(3);
    expect(r.average).toBe(4);
    expect(r.distribution).toEqual({ 1: 0, 2: 0, 3: 1, 4: 1, 5: 1 });
  });

  it("nenhuma nota → média null", () => {
    expect(summarizeRatings([null, null]).average).toBeNull();
  });
});

describe("avgAndMedian", () => {
  it("par, ímpar e vazio", () => {
    expect(avgAndMedian([10, 30, 20])).toEqual({ average: 20, median: 20 });
    expect(avgAndMedian([10, 20, 30, 100])).toEqual({
      average: 40,
      median: 25,
    });
    expect(avgAndMedian([])).toEqual({ average: null, median: null });
  });
});
