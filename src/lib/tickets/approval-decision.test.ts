/**
 * As três respostas do aprovador, e o que cada uma exige.
 *
 * O caso mais fácil de errar é a DATA: `new Date("2026-09-30")` é meia-noite
 * em UTC, ou seja, 21h do dia 29 em São Paulo. Um adiamento lido assim
 * liberaria o atendimento na NOITE ANTERIOR à data escolhida — de graça, sem
 * ninguém notar, porque a diferença é de poucas horas.
 */

import { describe, expect, it } from "vitest";
import {
  MAX_DEFER_DAYS,
  normalizeClientDecision,
  startOfDayInZone,
} from "./approval-decision";

const AGORA = new Date("2026-09-21T12:00:00.000Z");
const SP = "America/Sao_Paulo";

describe("aprovar", () => {
  it("não exige motivo", () => {
    const r = normalizeClientDecision(
      { decision: "APPROVED" },
      { now: AGORA, timeZone: SP },
    );
    expect(r).toEqual({
      decision: "APPROVED",
      reason: null,
      deferredUntil: null,
    });
  });

  it("aceita um motivo, se quiserem deixar registrado", () => {
    const r = normalizeClientDecision(
      { decision: "APPROVED", reason: "  pode seguir, urgente  " },
      { now: AGORA, timeZone: SP },
    );
    expect(r.reason).toBe("pode seguir, urgente");
  });

  it("nunca guarda data de adiamento", () => {
    // Uma data sobrando numa aprovação poderia ser lida depois como
    // adiamento e travar a execução que acabou de ser liberada.
    const r = normalizeClientDecision(
      { decision: "APPROVED", deferredUntil: "2026-12-01" },
      { now: AGORA, timeZone: SP },
    );
    expect(r.deferredUntil).toBeNull();
  });
});

describe("recusar", () => {
  it("EXIGE motivo", () => {
    // Uma recusa sem motivo não diz ao solicitante se é preço, prazo,
    // escopo ou engano — ele fica sem nada para agir.
    expect(() =>
      normalizeClientDecision(
        { decision: "REJECTED" },
        { now: AGORA, timeZone: SP },
      ),
    ).toThrow(/motivo/i);
  });

  it("recusa 'motivo' que só preenche o campo", () => {
    for (const lixo of ["", "   ", "ok", "não", "..."]) {
      expect(() =>
        normalizeClientDecision(
          { decision: "REJECTED", reason: lixo },
          { now: AGORA, timeZone: SP },
        ),
      ).toThrow(/motivo/i);
    }
  });

  it("com motivo, grava sem data", () => {
    const r = normalizeClientDecision(
      { decision: "REJECTED", reason: "Valor acima do orçamento do mês." },
      { now: AGORA, timeZone: SP },
    );
    expect(r.decision).toBe("REJECTED");
    expect(r.reason).toBe("Valor acima do orçamento do mês.");
    expect(r.deferredUntil).toBeNull();
  });
});

describe("adiar", () => {
  const MOTIVO = "Sem orçamento agora; retomar no próximo trimestre.";

  it("exige motivo E data", () => {
    // Sem data, "adiar" é uma recusa disfarçada: o chamado ficaria parado
    // para sempre sem ninguém ter dito não.
    expect(() =>
      normalizeClientDecision(
        { decision: "DEFERRED", reason: MOTIVO },
        { now: AGORA, timeZone: SP },
      ),
    ).toThrow(/at[ée] quando/i);
    expect(() =>
      normalizeClientDecision(
        { decision: "DEFERRED", deferredUntil: "2026-12-01" },
        { now: AGORA, timeZone: SP },
      ),
    ).toThrow(/motivo/i);
  });

  it("a data é lida no fuso do espaço, não em UTC", () => {
    // O ponto do teste: 2026-12-01 em São Paulo começa às 03:00 UTC do dia
    // 1º — não às 00:00 UTC (que seria 21h do dia 30/11 lá).
    const r = normalizeClientDecision(
      { decision: "DEFERRED", reason: MOTIVO, deferredUntil: "2026-12-01" },
      { now: AGORA, timeZone: SP },
    );
    expect(r.deferredUntil?.toISOString()).toBe("2026-12-01T03:00:00.000Z");
  });

  it("recusa data no passado e HOJE — adiar para hoje é não adiar", () => {
    for (const d of ["2026-09-20", "2026-09-01", "2025-01-01"]) {
      expect(() =>
        normalizeClientDecision(
          { decision: "DEFERRED", reason: MOTIVO, deferredUntil: d },
          { now: AGORA, timeZone: SP },
        ),
      ).toThrow(/a partir de amanhã/i);
    }
  });

  it("recusa adiamento além do teto — é um 'não' sem coragem", () => {
    const longe = new Date(
      AGORA.getTime() + (MAX_DEFER_DAYS + 5) * 24 * 60 * 60 * 1000,
    );
    expect(() =>
      normalizeClientDecision(
        { decision: "DEFERRED", reason: MOTIVO, deferredUntil: longe },
        { now: AGORA, timeZone: SP },
      ),
    ).toThrow(/recuse/i);
  });

  it("recusa data malformada em vez de virar Invalid Date", () => {
    for (const d of ["01/12/2026", "2026-13-45x", "amanhã"]) {
      expect(() =>
        normalizeClientDecision(
          { decision: "DEFERRED", reason: MOTIVO, deferredUntil: d },
          { now: AGORA, timeZone: SP },
        ),
      ).toThrow(/inv[áa]lida/i);
    }
  });
});

describe("startOfDayInZone", () => {
  it("acerta o horário de verão, em vez de cravar −03:00", () => {
    // Nova York muda de UTC−5 para UTC−4 em março. Offset fixo erraria por
    // uma hora durante meses, sem ninguém notar.
    expect(
      startOfDayInZone("2026-01-15", "America/New_York").toISOString(),
    ).toBe("2026-01-15T05:00:00.000Z");
    expect(
      startOfDayInZone("2026-07-15", "America/New_York").toISOString(),
    ).toBe("2026-07-15T04:00:00.000Z");
  });
});

describe("decisão desconhecida", () => {
  it("é recusada, nunca tratada como aprovação", () => {
    expect(() =>
      normalizeClientDecision(
        { decision: "MAYBE" as never },
        { now: AGORA, timeZone: SP },
      ),
    ).toThrow(/inv[áa]lida/i);
  });
});
