import { describe, it, expect } from "vitest";
import {
  createTaskSchema,
  updateTaskSchema,
  moveTaskSchema,
  manualTimeEntrySchema,
} from "./validation";

describe("createTaskSchema", () => {
  it("aceita tarefa mínima (só título)", () => {
    expect(
      createTaskSchema.safeParse({ title: "Ligar para o cliente" }).success,
    ).toBe(true);
  });

  it("exige título com ao menos 2 caracteres", () => {
    expect(createTaskSchema.safeParse({ title: "x" }).success).toBe(false);
  });

  it("normaliza strings vazias e aceita checklist", () => {
    const r = createTaskSchema.safeParse({
      title: "Postar conteúdo",
      description: "",
      checklist: [
        { text: "Escrever copy", done: false },
        { text: "Aprovar arte", done: true },
      ],
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.description).toBeUndefined();
      expect(r.data.checklist).toHaveLength(2);
    }
  });

  it("rejeita status e prioridade inválidos", () => {
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", status: "XPTO" }).success,
    ).toBe(false);
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", priority: "ALTA" }).success,
    ).toBe(false);
  });

  it("valida data de prazo", () => {
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", dueDate: "2026-06-30" })
        .success,
    ).toBe(true);
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", dueDate: "amanhã" })
        .success,
    ).toBe(false);
  });
});

describe("updateTaskSchema", () => {
  it("permite atualização parcial", () => {
    expect(updateTaskSchema.safeParse({ status: "DONE" }).success).toBe(true);
  });

  it("PR12 — chave clientId AUSENTE do body: continua undefined (campo intocado, nunca limpa o valor atual)", () => {
    const parsed = updateTaskSchema.safeParse({ status: "DONE" });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.clientId).toBeUndefined();
      expect("clientId" in parsed.data).toBe(false);
    }
  });

  it('PR12 — clientId enviado como string vazia ("Sem cliente" no form): vira null explícito (limpa o vínculo), nunca undefined', () => {
    const parsed = updateTaskSchema.safeParse({ clientId: "" });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.clientId).toBeNull();
    }
  });

  it("PR12 — clientId com um id real: passa normalmente", () => {
    const parsed = updateTaskSchema.safeParse({ clientId: "cli_123" });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.clientId).toBe("cli_123");
    }
  });
});

describe("tags", () => {
  it("aceita uma lista de etiquetas", () => {
    const r = createTaskSchema.safeParse({
      title: "Tarefa com etiquetas",
      tags: ["urgente", "cliente-vip"],
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.tags).toEqual(["urgente", "cliente-vip"]);
  });

  it("rejeita mais de 20 etiquetas", () => {
    const tags = Array.from({ length: 21 }, (_, i) => `tag${i}`);
    expect(createTaskSchema.safeParse({ title: "Tarefa", tags }).success).toBe(
      false,
    );
  });

  it("rejeita etiqueta vazia", () => {
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", tags: [""] }).success,
    ).toBe(false);
  });
});

describe("checklist com auditoria", () => {
  it("aceita item concluído com quem/quando", () => {
    const r = createTaskSchema.safeParse({
      title: "Tarefa",
      checklist: [
        {
          text: "Publicar",
          done: true,
          completedById: "user_1",
          completedByName: "Ismael",
          completedAt: new Date().toISOString(),
        },
      ],
    });
    expect(r.success).toBe(true);
  });

  it("aceita item sem auditoria (pendente)", () => {
    const r = createTaskSchema.safeParse({
      title: "Tarefa",
      checklist: [{ text: "Pendente", done: false }],
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.checklist?.[0].completedAt).toBeUndefined();
    }
  });
});

describe("Fase 8.4 — categoria, departamento, projeto, tempo previsto", () => {
  it("aceita categoria válida", () => {
    const r = createTaskSchema.safeParse({
      title: "Campanha de tráfego",
      category: "TRAFEGO_PAGO",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.category).toBe("TRAFEGO_PAGO");
  });

  it("rejeita categoria inválida (não é texto livre)", () => {
    const r = createTaskSchema.safeParse({
      title: "Tarefa",
      category: "MARKETING_DIGITAL_XYZ",
    });
    expect(r.success).toBe(false);
  });

  it("aceita departamento do catálogo de UserSpaceRole.departamentos", () => {
    const r = createTaskSchema.safeParse({
      title: "Tarefa",
      departamento: "comercial",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.departamento).toBe("comercial");
  });

  it("rejeita departamento fora do catálogo controlado", () => {
    const r = createTaskSchema.safeParse({
      title: "Tarefa",
      departamento: "departamento-inventado",
    });
    expect(r.success).toBe(false);
  });

  it("projeto é texto livre (rótulo de agrupamento, não FK)", () => {
    const r = createTaskSchema.safeParse({
      title: "Tarefa",
      projectName: "Site institucional v2",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.projectName).toBe("Site institucional v2");
  });

  it("tempo previsto (estimatedMinutes) respeita limite plausível", () => {
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", estimatedMinutes: 120 })
        .success,
    ).toBe(true);
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", estimatedMinutes: -5 })
        .success,
    ).toBe(false);
    expect(
      createTaskSchema.safeParse({ title: "Tarefa", estimatedMinutes: 999999 })
        .success,
    ).toBe(false);
  });
});

describe("moveTaskSchema", () => {
  it("aceita status + posição válidos", () => {
    expect(
      moveTaskSchema.safeParse({ status: "IN_PROGRESS", position: 2 }).success,
    ).toBe(true);
  });
  it("rejeita posição negativa", () => {
    expect(
      moveTaskSchema.safeParse({ status: "TODO", position: -1 }).success,
    ).toBe(false);
  });
});

describe("manualTimeEntrySchema — Fase 8.6", () => {
  const valid = {
    startedAt: "2026-03-10T10:00:00.000Z",
    endedAt: "2026-03-10T11:00:00.000Z",
    justification: "Trabalho executado offline",
  };

  it("aceita lançamento próprio (sem performedById) com justificativa", () => {
    expect(manualTimeEntrySchema.safeParse(valid).success).toBe(true);
  });

  it("exige justificativa não-vazia", () => {
    expect(
      manualTimeEntrySchema.safeParse({ ...valid, justification: "" }).success,
    ).toBe(false);
    expect(
      manualTimeEntrySchema.safeParse({ ...valid, justification: "oi" })
        .success,
    ).toBe(false); // menor que o mínimo de 3 caracteres
  });

  it("rejeita fim antes (ou igual) ao início", () => {
    expect(
      manualTimeEntrySchema.safeParse({
        ...valid,
        endedAt: valid.startedAt,
      }).success,
    ).toBe(false);
    expect(
      manualTimeEntrySchema.safeParse({
        ...valid,
        startedAt: "2026-03-10T12:00:00.000Z",
        endedAt: "2026-03-10T11:00:00.000Z",
      }).success,
    ).toBe(false);
  });

  it("rejeita lançamento maior que 24h", () => {
    expect(
      manualTimeEntrySchema.safeParse({
        ...valid,
        startedAt: "2026-03-10T00:00:00.000Z",
        endedAt: "2026-03-11T01:00:00.000Z",
      }).success,
    ).toBe(false);
  });

  it("16. ignora seconds/regularSeconds/overtimeSeconds/space/scheduleSnapshot enviados pelo client — não fazem parte do schema aceito", () => {
    const r = manualTimeEntrySchema.safeParse({
      ...valid,
      seconds: 999999,
      regularSeconds: 999999,
      overtimeSeconds: 0,
      space: "solar", // tentativa de forjar o espaço
      scheduleSnapshot: { workDays: [], workStart: "00:00", workEnd: "00:00" },
    });
    expect(r.success).toBe(true);
    if (r.success) {
      const data = r.data as Record<string, unknown>;
      expect(data.seconds).toBeUndefined();
      expect(data.regularSeconds).toBeUndefined();
      expect(data.overtimeSeconds).toBeUndefined();
      expect(data.space).toBeUndefined();
      expect(data.scheduleSnapshot).toBeUndefined();
      // Só os 4 campos do schema sobrevivem (performedById é opcional/omitido).
      expect(Object.keys(r.data).sort()).toEqual(
        ["endedAt", "justification", "startedAt"].sort(),
      );
    }
  });

  it("aceita performedById quando informado (autorização é responsabilidade do repositório, não do Zod)", () => {
    const r = manualTimeEntrySchema.safeParse({
      ...valid,
      performedById: "user_outro",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.performedById).toBe("user_outro");
  });
});
