// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { TarefaCard } from "./TarefaCard";
import type { TaskDTO } from "@/lib/tarefas/types";

afterEach(cleanup);

/** Fábrica mínima de TaskDTO — mesmo padrão de lib/tarefas/board-filters.test.ts. */
function makeTask(overrides: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id: "task_1",
    tenantId: "leadforge",
    space: "myfamily",
    title: "Tarefa de teste",
    description: null,
    clientId: null,
    status: "TODO",
    priority: "MEDIUM",
    dueDate: null,
    nextAction: null,
    nextActionAt: null,
    checklist: [],
    tags: [],
    estimatedMinutes: null,
    trackedSeconds: 0,
    position: 0,
    assigneeId: null,
    teamRoleId: null,
    dependsOnId: null,
    slaHours: null,
    approvalType: "NONE",
    contractId: null,
    proposalId: null,
    dealId: null,
    ticketId: null,
    type: "TASK",
    contactId: null,
    outcome: null,
    followUpResult: null,
    recurrence: null,
    recurrenceBaseDate: null,
    remindBeforeMinutes: null,
    createdById: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    completedAt: null,
    startedAt: null,
    category: null,
    departamento: null,
    projectName: null,
    projectPlanId: null,
    projectPlanStageId: null,
    meetingId: null,
    ...overrides,
  } as TaskDTO;
}

describe("TarefaCard", () => {
  it("MyFamily: não mostra a linha 'Projeto' mesmo com projectName preenchido", () => {
    render(
      <TarefaCard
        task={makeTask({ projectName: "Plano Reforma" })}
        spaceId="myfamily"
      />,
    );
    expect(screen.queryByText("Plano Reforma")).not.toBeInTheDocument();
  });

  it("Outro Space: mostra a linha 'Projeto' normalmente", () => {
    render(
      <TarefaCard
        task={makeTask({ projectName: "Site institucional" })}
        spaceId="marketing"
      />,
    );
    expect(screen.getByText("Site institucional")).toBeInTheDocument();
  });

  it("destaca em torno do card quando há vínculo real com projeto", () => {
    const { container } = render(
      <TarefaCard
        task={makeTask({
          projectPlanId: "plan-1",
          projectName: "Projeto destaque",
        })}
        spaceId="myfamily"
      />,
    );

    const card = container.querySelector('[data-project-linked="true"]');
    expect(card).toHaveClass("ring-1", "ring-violet-400/60");
  });

  it("não destaca nome de projeto legado sem vínculo real", () => {
    const { container } = render(
      <TarefaCard task={makeTask({ projectName: "Projeto antigo" })} />,
    );
    expect(container.querySelector("[data-project-linked]")).toBeNull();
  });

  it("etiqueta com cor no catálogo usa a cor; sem cor cai no estilo neutro", () => {
    render(
      <TarefaCard
        task={makeTask({ tags: ["Financeiro", "SemCatalogo"] })}
        tagColors={{ Financeiro: "#2563eb" }}
      />,
    );
    const financeiro = screen.getByText("Financeiro");
    expect(financeiro.closest("span")).toHaveStyle({
      color: "rgb(37, 99, 235)",
    });

    const semCatalogo = screen.getByText("SemCatalogo");
    expect(semCatalogo.closest("span")).toHaveClass("text-navy-100/50");
  });

  it("faixa lateral de destaque usa a cor da PRIMEIRA etiqueta", () => {
    const { container } = render(
      <TarefaCard
        task={makeTask({ tags: ["Urgente", "Financeiro"] })}
        tagColors={{ Urgente: "#059669", Financeiro: "#2563eb" }}
      />,
    );
    const stripe = container.querySelector('span[aria-hidden="true"]');
    expect(stripe).toHaveStyle({ backgroundColor: "rgb(5, 150, 105)" });
  });

  it("sem etiquetas, nenhuma faixa de destaque aparece", () => {
    const { container } = render(<TarefaCard task={makeTask({ tags: [] })} />);
    expect(
      container.querySelector('span[aria-hidden="true"]'),
    ).not.toBeInTheDocument();
  });

  it("task vinda de chamado mostra o badge CHAMADO e o código MF-0001", () => {
    render(
      <TarefaCard
        task={makeTask({
          ticketId: "tkt_1",
          ticketCode: "MF-0001",
          title: "[TICKET MF-0001] Problema acesso sistema",
        })}
      />,
    );

    expect(screen.getByText("Chamado")).toBeInTheDocument();
    expect(screen.getByText("MF-0001")).toBeInTheDocument();
    // O prefixo sai do título: o código já está no badge, repetir é ruído.
    expect(screen.getByText("Problema acesso sistema")).toBeInTheDocument();
    expect(
      screen.queryByText("[TICKET MF-0001] Problema acesso sistema"),
    ).not.toBeInTheDocument();
  });

  it("task normal NÃO ganha badge de chamado nem tem o título alterado", () => {
    render(<TarefaCard task={makeTask({ title: "Revisar contrato" })} />);

    expect(screen.queryByText("Chamado")).not.toBeInTheDocument();
    expect(screen.getByText("Revisar contrato")).toBeInTheDocument();
  });

  it("chamado legado (título sem prefixo) ainda ganha o badge — o badge vem do código, não do título", () => {
    render(
      <TarefaCard
        task={makeTask({ ticketCode: "MF-0042", title: "Título antigo" })}
      />,
    );

    expect(screen.getByText("Chamado")).toBeInTheDocument();
    expect(screen.getByText("MF-0042")).toBeInTheDocument();
    expect(screen.getByText("Título antigo")).toBeInTheDocument();
  });

  it("prioridade continua separada de etiqueta (nunca vira uma etiqueta)", () => {
    render(
      <TarefaCard
        task={makeTask({ priority: "URGENT", tags: ["Urgente"] })}
        tagColors={{ Urgente: "#059669" }}
      />,
    );
    // "Urgente" aparece 2x: o badge de prioridade ("Urgente" é o label de
    // URGENT) e o chip da etiqueta — são elementos DIFERENTES, não fundidos.
    expect(screen.getAllByText("Urgente")).toHaveLength(2);
  });
});
