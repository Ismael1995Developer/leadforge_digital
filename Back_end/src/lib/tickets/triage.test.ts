/**
 * Regras puras da triagem. É aqui que dinheiro é decidido, então cada caso
 * de borda do briefing tem um teste próprio — sobretudo a exposição
 * EXATAMENTE igual ao limite, que é onde um `>=` distraído cobraria
 * aprovação de quem ainda está dentro do combinado.
 */

import { describe, expect, it } from "vitest";
import {
  decideExposure,
  estimatedAmountCents,
  executionBlockReason,
  formatMinutes,
  isExecutionAllowed,
  toMinutePresets,
  triageDueAt,
  triageSlaView,
} from "./triage";

describe("estimatedAmountCents", () => {
  it("90 min a R$ 150,00/h = R$ 225,00", () => {
    expect(estimatedAmountCents(90, 15000)).toBe(22500);
  });

  it("1h a R$ 150,00/h = R$ 150,00", () => {
    expect(estimatedAmountCents(60, 15000)).toBe(15000);
  });

  it("30 min a R$ 150,00/h = R$ 75,00", () => {
    expect(estimatedAmountCents(30, 15000)).toBe(7500);
  });

  it("NÃO arredonda horas para inteiro — 50min não vira 1h", () => {
    // 50 × 15000 / 60 = 12500. Arredondar pra 1h daria 15000.
    expect(estimatedAmountCents(50, 15000)).toBe(12500);
  });

  it("multiplica antes de dividir — minuto que gera dízima não perde centavo", () => {
    // 10 min a R$ 100,00/h: 10 × 10000 / 60 = 1666,67 → 1667 centavos.
    // Convertendo pra hora primeiro (0,1666…h) o erro entraria no preço.
    expect(estimatedAmountCents(10, 10000)).toBe(1667);
  });

  it("estimativa zero vale zero (mas quem chama é que decide se aceita)", () => {
    expect(estimatedAmountCents(0, 15000)).toBe(0);
  });
});

describe("decideExposure", () => {
  const LIMIT = 200000; // R$ 2.000,00

  it("abaixo do limite: não exige aprovação", () => {
    const d = decideExposure({
      currentExposureCents: 180000,
      ticketAmountCents: 10000,
      limitCents: LIMIT,
    });
    expect(d.projectedExposureCents).toBe(190000);
    expect(d.requiresClientApproval).toBe(false);
  });

  it("EXATAMENTE no limite: NÃO exige aprovação — o teto é permitido", () => {
    const d = decideExposure({
      currentExposureCents: 180000,
      ticketAmountCents: 20000,
      limitCents: LIMIT,
    });
    expect(d.projectedExposureCents).toBe(LIMIT);
    expect(d.requiresClientApproval).toBe(false);
  });

  it("um centavo acima do limite: exige aprovação", () => {
    const d = decideExposure({
      currentExposureCents: 180000,
      ticketAmountCents: 20001,
      limitCents: LIMIT,
    });
    expect(d.requiresClientApproval).toBe(true);
  });

  it("o exemplo do briefing: 1.800 + 300 = 2.100 sobre limite 2.000 → aprovação", () => {
    const d = decideExposure({
      currentExposureCents: 180000,
      ticketAmountCents: 30000,
      limitCents: LIMIT,
    });
    expect(d.projectedExposureCents).toBe(210000);
    expect(d.requiresClientApproval).toBe(true);
  });

  it("já acima do limite: qualquer chamado novo continua exigindo aprovação", () => {
    const d = decideExposure({
      currentExposureCents: 230000,
      ticketAmountCents: 100, // R$ 1,00
      limitCents: LIMIT,
    });
    expect(d.requiresClientApproval).toBe(true);
  });

  it("primeiro chamado, exposição zero, abaixo do limite → liberado", () => {
    const d = decideExposure({
      currentExposureCents: 0,
      ticketAmountCents: 30000,
      limitCents: LIMIT,
    });
    expect(d.requiresClientApproval).toBe(false);
  });

  it("usa VALOR, nunca quantidade — 10 chamados baratos não exigem aprovação", () => {
    const d = decideExposure({
      currentExposureCents: 10 * 1000, // 10 chamados de R$ 10,00
      ticketAmountCents: 1000,
      limitCents: LIMIT,
    });
    expect(d.requiresClientApproval).toBe(false);
  });
});

describe("triageDueAt", () => {
  it("soma o SLA configurado à abertura", () => {
    const created = new Date("2026-09-14T10:00:00.000Z");
    expect(triageDueAt(created, 24).toISOString()).toBe(
      "2026-09-15T10:00:00.000Z",
    );
  });

  it("o SLA não é fixo em 24h — 4h também vale", () => {
    const created = new Date("2026-09-14T10:00:00.000Z");
    expect(triageDueAt(created, 4).toISOString()).toBe(
      "2026-09-14T14:00:00.000Z",
    );
  });
});

describe("triageSlaView", () => {
  const due = new Date("2026-09-15T10:00:00.000Z");

  it("dentro do prazo, com folga", () => {
    const v = triageSlaView({
      dueAt: due,
      triagedAt: null,
      now: new Date("2026-09-14T10:00:00.000Z"),
    });
    expect(v.status).toBe("ON_TIME");
    expect(v.label).toContain("Vence em");
  });

  it("nas últimas 4h vira alerta", () => {
    const v = triageSlaView({
      dueAt: due,
      triagedAt: null,
      now: new Date("2026-09-15T07:00:00.000Z"),
    });
    expect(v.status).toBe("DUE_SOON");
  });

  it("depois do prazo, atrasado", () => {
    const v = triageSlaView({
      dueAt: due,
      triagedAt: null,
      now: new Date("2026-09-15T12:00:00.000Z"),
    });
    expect(v.status).toBe("OVERDUE");
    expect(v.label).toContain("Atrasado");
    expect(v.minutesRemaining).toBeLessThan(0);
  });

  it("triado já não tem prazo correndo, mesmo que a data tenha passado", () => {
    const v = triageSlaView({
      dueAt: due,
      triagedAt: new Date("2026-09-14T11:00:00.000Z"),
      now: new Date("2026-09-20T00:00:00.000Z"),
    });
    expect(v.status).toBe("DONE");
  });

  it("chamado antigo sem prazo gravado não vira 'atrasado' retroativo", () => {
    const v = triageSlaView({
      dueAt: null,
      triagedAt: null,
      now: new Date("2026-09-20T00:00:00.000Z"),
    });
    expect(v.status).toBe("ON_TIME");
  });
});

describe("presets do seletor", () => {
  it("formata minutos como a pessoa lê", () => {
    expect(formatMinutes(30)).toBe("30min");
    expect(formatMinutes(60)).toBe("1h");
    expect(formatMinutes(90)).toBe("1h30");
    expect(formatMinutes(120)).toBe("2h");
    expect(formatMinutes(300)).toBe("5h");
  });

  it("nunca expõe a lista crua: 120,180,240,300 vira 2h, 3h, 4h, 5h", () => {
    expect(toMinutePresets([120, 180, 240, 300]).map((p) => p.label)).toEqual([
      "2h",
      "3h",
      "4h",
      "5h",
    ]);
  });

  it("ordena e remove duplicados", () => {
    expect(toMinutePresets([180, 60, 180, 30]).map((p) => p.minutes)).toEqual([
      30, 60, 180,
    ]);
  });

  it("descarta valor inválido em vez de derrubar a tela", () => {
    expect(
      toMinutePresets([60, 0, -30, 1.5, NaN, 120]).map((p) => p.minutes),
    ).toEqual([60, 120]);
  });

  it("configuração vazia devolve lista vazia — a UI cai no Personalizado", () => {
    expect(toMinutePresets([])).toEqual([]);
  });
});

describe("liberação de execução", () => {
  it.each([
    ["READY", true],
    ["APPROVED", true],
    ["PENDING_TRIAGE", false],
    ["AWAITING_CLIENT_APPROVAL", false],
    ["REJECTED", false],
  ] as const)(
    "%s faturável → execução liberada: %s",
    (triageState, allowed) => {
      expect(isExecutionAllowed({ triageState, billingKind: "BILLABLE" })).toBe(
        allowed,
      );
    },
  );

  it.each([
    ["PENDING_TRIAGE", "triagem"],
    ["AWAITING_CLIENT_APPROVAL", "aprovação"],
    ["REJECTED", "recusou"],
  ] as const)("%s explica o motivo do bloqueio", (triageState, trecho) => {
    const reason = executionBlockReason({
      triageState,
      billingKind: "BILLABLE",
      code: "MF-0001",
    });
    expect(reason).toContain(trecho);
    expect(reason).toContain("MF-0001");
  });

  it("estado liberado não produz motivo de bloqueio", () => {
    for (const triageState of ["READY", "APPROVED"] as const) {
      expect(
        executionBlockReason({ triageState, billingKind: "BILLABLE" }),
      ).toBeNull();
    }
  });

  it.each([
    ["REJECTED", "NON_BILLABLE_PROJECT"],
    ["REJECTED", "NON_BILLABLE_WARRANTY"],
    ["AWAITING_CLIENT_APPROVAL", "NON_BILLABLE_PROJECT"],
    ["AWAITING_CLIENT_APPROVAL", "NON_BILLABLE_WARRANTY"],
  ] as const)(
    "%s deixa de travar quando a cobrança acabou (%s)",
    (triageState, billingKind) => {
      expect(isExecutionAllowed({ triageState, billingKind })).toBe(true);
    },
  );

  it("recusa de chamado ainda faturável (ou cortesia da triagem) continua travando", () => {
    for (const billingKind of ["BILLABLE", "NON_BILLABLE_OTHER"] as const) {
      expect(isExecutionAllowed({ triageState: "REJECTED", billingKind })).toBe(
        false,
      );
    }
  });

  it("triagem pendente trava mesmo com gratuidade de projeto — sem ela não há estimativa", () => {
    expect(
      isExecutionAllowed({
        triageState: "PENDING_TRIAGE",
        billingKind: "NON_BILLABLE_PROJECT",
      }),
    ).toBe(false);
  });
});

describe("execução de chamado ADIADO", () => {
  const base = {
    triageState: "DEFERRED" as const,
    billingKind: "BILLABLE" as const,
    code: "MF-0001",
  };
  const amanha = new Date(Date.now() + 24 * 3600 * 1000);
  const ontem = new Date(Date.now() - 24 * 3600 * 1000);

  it("antes da data, a execução continua travada", () => {
    // Adiar é aprovar para MAIS TARDE; liberar já tornaria a data decorativa.
    const motivo = executionBlockReason({ ...base, deferredUntil: amanha });
    expect(motivo).toMatch(/adiado/i);
    expect(isExecutionAllowed({ ...base, deferredUntil: amanha })).toBe(false);
  });

  it("o motivo informa a data, para o técnico saber quando volta", () => {
    const motivo = executionBlockReason({ ...base, deferredUntil: amanha });
    expect(motivo).toContain(
      amanha.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }),
    );
    expect(motivo).toContain("MF-0001");
  });

  it("chegada a data, libera sozinho — sem ninguém reprocessar nada", () => {
    expect(isExecutionAllowed({ ...base, deferredUntil: ontem })).toBe(true);
  });

  it("sem data, trava e diz que a data não foi definida", () => {
    const motivo = executionBlockReason({ ...base, deferredUntil: null });
    expect(motivo).toMatch(/não definida/i);
  });

  it("bug de projeto/garantia não trava: não há cobrança pendente de aval", () => {
    // Mesma regra de AWAITING_CLIENT_APPROVAL e REJECTED — o que trava é o
    // dinheiro, não o estado por si.
    for (const kind of [
      "NON_BILLABLE_PROJECT",
      "NON_BILLABLE_WARRANTY",
    ] as const) {
      expect(
        isExecutionAllowed({
          ...base,
          billingKind: kind,
          deferredUntil: amanha,
        }),
      ).toBe(true);
    }
  });
});
