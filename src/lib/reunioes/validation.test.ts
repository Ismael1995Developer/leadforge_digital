import { describe, it, expect } from "vitest";
import { endMeetingSchema } from "./validation";

const baseSpecs = [{ itemId: "it_1", mode: "own" as const }];

describe("endMeetingSchema — plano de projeto (Evolução MyFamily)", () => {
  it("1. actionMode ausente ou 'tasks' não exige projectPlan", () => {
    expect(endMeetingSchema.safeParse({ specs: baseSpecs }).success).toBe(true);
    expect(
      endMeetingSchema.safeParse({ specs: baseSpecs, actionMode: "tasks" })
        .success,
    ).toBe(true);
  });

  it("2. actionMode 'project' sem projectPlan é rejeitado", () => {
    const r = endMeetingSchema.safeParse({
      specs: baseSpecs,
      actionMode: "project",
    });
    expect(r.success).toBe(false);
  });

  it("3. actionMode 'both' sem projectPlan é rejeitado", () => {
    const r = endMeetingSchema.safeParse({
      specs: baseSpecs,
      actionMode: "both",
    });
    expect(r.success).toBe(false);
  });

  it("4. actionMode 'project' com projectPlan válido passa", () => {
    const r = endMeetingSchema.safeParse({
      specs: baseSpecs,
      actionMode: "project",
      projectPlan: {
        name: "Projeto X",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
      },
    });
    expect(r.success).toBe(true);
  });

  it("5. endDate antes de startDate é rejeitado", () => {
    const r = endMeetingSchema.safeParse({
      specs: baseSpecs,
      actionMode: "project",
      projectPlan: {
        name: "Projeto X",
        startDate: "2026-09-15",
        endDate: "2026-09-01",
      },
    });
    expect(r.success).toBe(false);
  });

  it("6. endDate igual a startDate é aceito (duração de 0 dias é válida)", () => {
    const r = endMeetingSchema.safeParse({
      specs: baseSpecs,
      actionMode: "project",
      projectPlan: {
        name: "Projeto X",
        startDate: "2026-09-01",
        endDate: "2026-09-01",
      },
    });
    expect(r.success).toBe(true);
  });

  it("7. spec por item aceita title/assigneeId/note/includeInProjectPlan", () => {
    const r = endMeetingSchema.safeParse({
      specs: [
        {
          itemId: "it_1",
          mode: "own",
          title: "Título custom",
          assigneeId: "user_1",
          note: "observação",
          includeInProjectPlan: false,
        },
      ],
    });
    expect(r.success).toBe(true);
  });

  it("8. projectPlan aceita complexity (um dos 4 valores fechados) e plannedEstimatedMinutes", () => {
    for (const complexity of ["SIMPLE", "MEDIUM", "HIGH", "VERY_HIGH"]) {
      const r = endMeetingSchema.safeParse({
        specs: baseSpecs,
        actionMode: "project",
        projectPlan: {
          name: "Projeto X",
          startDate: "2026-09-01",
          endDate: "2026-09-15",
          complexity,
          plannedEstimatedMinutes: 1440,
        },
      });
      expect(r.success).toBe(true);
    }
  });

  it("9. projectPlan sem complexity/plannedEstimatedMinutes continua válido (compatibilidade com o formulário antigo)", () => {
    const r = endMeetingSchema.safeParse({
      specs: baseSpecs,
      actionMode: "project",
      projectPlan: {
        name: "Projeto X",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
      },
    });
    expect(r.success).toBe(true);
  });

  it("10. complexity fora do enum fechado é rejeitado", () => {
    const r = endMeetingSchema.safeParse({
      specs: baseSpecs,
      actionMode: "project",
      projectPlan: {
        name: "Projeto X",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
        complexity: "ULTRA_MEGA_HIGH",
      },
    });
    expect(r.success).toBe(false);
  });

  it("11. plannedEstimatedMinutes negativo é rejeitado", () => {
    const r = endMeetingSchema.safeParse({
      specs: baseSpecs,
      actionMode: "project",
      projectPlan: {
        name: "Projeto X",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
        plannedEstimatedMinutes: -1,
      },
    });
    expect(r.success).toBe(false);
  });

  it("12. plannedEstimatedMinutes não inteiro é rejeitado", () => {
    const r = endMeetingSchema.safeParse({
      specs: baseSpecs,
      actionMode: "project",
      projectPlan: {
        name: "Projeto X",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
        plannedEstimatedMinutes: 12.5,
      },
    });
    expect(r.success).toBe(false);
  });

  it("13. plannedEstimatedMinutes acima do limite razoável (100000) é rejeitado", () => {
    const r = endMeetingSchema.safeParse({
      specs: baseSpecs,
      actionMode: "project",
      projectPlan: {
        name: "Projeto X",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
        plannedEstimatedMinutes: 100001,
      },
    });
    expect(r.success).toBe(false);
  });
});
