/**
 * Testes puros do relatório de Jornada (Fase 9.1) — sem runtime/Postgres.
 * Cobre o item de teste obrigatório #9: relatório consolidado separa
 * colaboradores (nome real, nunca "Eu (humano)") + total geral.
 */
import { describe, it, expect } from "vitest";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { renderJornadaReportHtml, renderJornadaReportText } from "./report";
import type { JornadaDTO, JornadaPersonTotal } from "./types";

const META = {
  personName: "Equipe",
  kindLabel: "Semanal",
  spaceName: "LeadForge Digital",
};

const NO_TARGET = {
  weeklyTargetMinutes: null,
  workedWeekMinutes: 0,
  remainingMinutes: null,
  completionPercent: null,
  overtimeAgainstWeeklyTargetMinutes: null,
  targetStatus: "NO_TARGET" as const,
};

function personTotal(
  overrides: Partial<JornadaPersonTotal> = {},
): JornadaPersonTotal {
  return {
    userId: "u1",
    name: "Pessoa de Teste",
    totalSeconds: 0,
    regularSeconds: 0,
    overtimeSeconds: 0,
    unclassifiedSeconds: 0,
    taskCount: 0,
    sessionCount: 0,
    ...NO_TARGET,
    ...overrides,
  };
}

function baseDto(overrides: Partial<JornadaDTO> = {}): JornadaDTO {
  return {
    from: "2026-03-09",
    to: "2026-03-15",
    weeklyTargetInPeriod: false,
    totalSeconds: 9000,
    humanSeconds: 9000,
    humanRegularSeconds: 7200,
    humanOvertimeSeconds: 1800,
    humanUnclassifiedSeconds: 0,
    assistedSeconds: 0,
    estimatedSeconds: 0,
    ...NO_TARGET,
    byExecutor: [
      { executor: "HUMAN", seconds: 9000, sessions: 2 },
      { executor: "AI", seconds: 0, sessions: 0 },
      { executor: "SYSTEM", seconds: 0, sessions: 0 },
      { executor: "MONITORING", seconds: 0, sessions: 0 },
    ],
    byUser: [],
    byDay: [],
    byTask: [],
    sessions: [],
    taskCount: 0,
    sessionCount: 2,
    daysWithWork: 2,
    ...overrides,
  };
}

describe("renderJornadaReportHtml — consolidado separa colaboradores (Fase 9.1)", () => {
  it("9. modo consolidado (>1 pessoa) gera seção 'Por colaborador' com cada nome + total geral", () => {
    const dto = baseDto({
      byUser: [
        personTotal({
          userId: "u1",
          name: "Ismael Correia",
          totalSeconds: 7200,
          regularSeconds: 6000,
          overtimeSeconds: 1200,
          taskCount: 2,
          sessionCount: 3,
        }),
        personTotal({
          userId: "u2",
          name: "Maria Silva",
          totalSeconds: 1800,
          regularSeconds: 1200,
          overtimeSeconds: 600,
          taskCount: 1,
          sessionCount: 1,
        }),
      ],
    });

    const html = renderJornadaReportHtml(dto, META);

    expect(html).toContain("Por colaborador");
    expect(html).toContain("Ismael Correia");
    expect(html).toContain("Maria Silva");
    expect(html).toContain("Total geral");
    expect(html).toContain(fmtDuration(dto.humanSeconds)); // total geral bate com humanSeconds
    expect(html).not.toContain("Eu (humano)"); // nunca o rótulo genérico

    const text = renderJornadaReportText(dto, META);
    expect(text).toContain("Por colaborador:");
    expect(text).toContain("Ismael Correia");
    expect(text).toContain("Maria Silva");
  });

  it("modo individual (1 pessoa em byUser) mostra o nome real, sem tabela redundante", () => {
    const dto = baseDto({
      byUser: [
        personTotal({
          userId: "u1",
          name: "Ismael Correia",
          totalSeconds: 9000,
          regularSeconds: 7200,
          overtimeSeconds: 1800,
          taskCount: 2,
          sessionCount: 2,
        }),
      ],
    });

    const html = renderJornadaReportHtml(dto, META);

    expect(html).toContain("Ismael Correia"); // aparece em "Quem executou"
    expect(html).not.toContain("Por colaborador"); // sem tabela redundante p/ 1 pessoa só
    expect(html).not.toContain("Eu (humano)");

    const text = renderJornadaReportText(dto, META);
    expect(text).not.toContain("Por colaborador:");
  });

  it("inclui space e período no cabeçalho do relatório", () => {
    const dto = baseDto();
    const html = renderJornadaReportHtml(dto, META);
    expect(html).toContain(META.spaceName);
    expect(html).toContain("09/03/2026");
    expect(html).toContain("15/03/2026");

    const text = renderJornadaReportText(dto, META);
    expect(text).toContain(META.spaceName);
  });

  it("horas normais/extras/não classificadas aparecem explícitas no relatório", () => {
    const dto = baseDto({ humanUnclassifiedSeconds: 600 });
    const html = renderJornadaReportHtml(dto, META);
    expect(html).toContain(fmtDuration(dto.humanRegularSeconds));
    expect(html).toContain(fmtDuration(dto.humanOvertimeSeconds));
    expect(html).toContain(fmtDuration(600));
    expect(html).toContain("Não classificado");

    const text = renderJornadaReportText(dto, META);
    expect(text).toContain(`Normal: ${fmtDuration(dto.humanRegularSeconds)}`);
    expect(text).toContain(`Extra: ${fmtDuration(dto.humanOvertimeSeconds)}`);
    expect(text).toContain("Não classificado: ");
  });

  it("IA/Sistema/Monitoramento continuam listados como categorias próprias", () => {
    const dto = baseDto({
      totalSeconds: 12000,
      assistedSeconds: 3000,
      byExecutor: [
        { executor: "HUMAN", seconds: 9000, sessions: 2 },
        { executor: "AI", seconds: 2000, sessions: 1 },
        { executor: "SYSTEM", seconds: 700, sessions: 1 },
        { executor: "MONITORING", seconds: 300, sessions: 1 },
      ],
      byUser: [
        personTotal({
          userId: "u1",
          name: "Ismael Correia",
          totalSeconds: 9000,
          regularSeconds: 7200,
          overtimeSeconds: 1800,
          taskCount: 2,
          sessionCount: 2,
        }),
      ],
    });

    const html = renderJornadaReportHtml(dto, META);
    expect(html).toContain("IA");
    expect(html).toContain("Sistema");
    expect(html).toContain("Monitoramento");
  });
});
