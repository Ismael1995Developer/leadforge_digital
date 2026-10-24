// @vitest-environment jsdom
/**
 * Simplificação do formulário de Task no Space MyFamily (§5): "Projeto",
 * "Quando"/"Próxima ação" e "Resultado/observações" saem da experiência —
 * os campos continuam existindo no model/backend (nada é removido do
 * schema), só não aparecem na UI deste Space. Outros Spaces preservam tudo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { TarefaForm } from "./TarefaForm";
import type { KanbanColumn } from "@backend/lib/spaces/config";

const STATUS_OPTIONS: KanbanColumn[] = [
  { status: "TODO", label: "A Fazer" },
  { status: "DONE", label: "Concluído" },
];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TarefaForm — simplificação MyFamily", () => {
  it("MyFamily: não mostra Projeto, Próxima ação, Quando nem Resultado/observações", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="myfamily"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText("Projeto")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Próxima ação")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Quando")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Resultado / observações da atividade"),
    ).not.toBeInTheDocument();
  });

  it("Outro Space (marketing): mantém os 4 campos", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="marketing"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Projeto")).toBeInTheDocument();
    expect(screen.getByLabelText("Próxima ação")).toBeInTheDocument();
    expect(screen.getByLabelText("Quando")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Resultado / observações da atividade"),
    ).toBeInTheDocument();
  });

  it("MyFamily continua mostrando o seletor de etiquetas (não removido)", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        space="myfamily"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Etiquetas")).toBeInTheDocument();
  });
});
