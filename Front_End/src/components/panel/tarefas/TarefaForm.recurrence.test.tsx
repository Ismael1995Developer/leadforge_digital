// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import { TarefaForm } from "./TarefaForm";
import { combineDateAndTime } from "@backend/lib/tarefas/time";
import type { KanbanColumn } from "@backend/lib/spaces/config";

let fetchMock: ReturnType<typeof vi.fn>;

const STATUS_OPTIONS: KanbanColumn[] = [
  { status: "BACKLOG", label: "Backlog" },
  { status: "TODO", label: "A Fazer" },
  { status: "DONE", label: "Concluído" },
];

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ task: { id: "task-1" } }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TarefaForm — recorrência (Fase 9)", () => {
  it("sem recorrência selecionada, não mostra Horário/prévia", () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText("Horário")).not.toBeInTheDocument();
    expect(screen.queryByText("Dia/horário aplicável")).not.toBeInTheDocument();
  });

  it("ao escolher uma frequência, mostra Horário + Dia/horário aplicável + Próxima ocorrência", async () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Recorrência"), {
      target: { value: "WEEKLY" },
    });

    expect(screen.getByLabelText("Horário")).toBeInTheDocument();
    expect(screen.getByText("Dia/horário aplicável")).toBeInTheDocument();
    expect(screen.getByText("Próxima ocorrência")).toBeInTheDocument();
    // Sem prazo ainda definido — mostra o hint em vez de um cálculo errado.
    expect(
      screen.getByText("Defina o prazo para calcular."),
    ).toBeInTheDocument();
  });

  it("com prazo + horário definidos, calcula 'dia/horário aplicável' e a próxima ocorrência (WEEKLY preserva dia da semana)", async () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Recorrência"), {
      target: { value: "WEEKLY" },
    });
    // 2026-08-17 é uma segunda-feira.
    fireEvent.change(screen.getByLabelText("Prazo"), {
      target: { value: "2026-08-17" },
    });
    fireEvent.change(screen.getByLabelText("Horário"), {
      target: { value: "08:30" },
    });

    await waitFor(() =>
      expect(screen.getByText("Toda segunda-feira, 08:30")).toBeInTheDocument(),
    );
    // Próxima ocorrência = +7 dias, mesma segunda-feira e horário.
    expect(screen.getByText(/24\/08\/2026.*08:30/)).toBeInTheDocument();
  });

  it("MONTHLY com prazo dia 31 mostra 'Todo dia 31' na prévia", async () => {
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Recorrência"), {
      target: { value: "MONTHLY" },
    });
    fireEvent.change(screen.getByLabelText("Prazo"), {
      target: { value: "2026-01-31" },
    });
    fireEvent.change(screen.getByLabelText("Horário"), {
      target: { value: "10:00" },
    });

    await waitFor(() =>
      expect(screen.getByText("Todo dia 31, 10:00")).toBeInTheDocument(),
    );
  });

  it("ao salvar com recorrência ativa, envia dueDate como data+hora combinadas (não serviceIds/campo novo)", async () => {
    const onSuccess = vi.fn();
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Planejamento semanal" },
    });
    fireEvent.change(screen.getByLabelText("Recorrência"), {
      target: { value: "WEEKLY" },
    });
    fireEvent.change(screen.getByLabelText("Prazo"), {
      target: { value: "2026-08-17" },
    });
    fireEvent.change(screen.getByLabelText("Horário"), {
      target: { value: "08:30" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Criar tarefa" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/tarefas",
    );
    const body = JSON.parse(call![1].body);
    // combineDateAndTime interpreta hora LOCAL do navegador (mesmo padrão de
    // LancarHorasModal) — compara contra a mesma função em vez de um ISO
    // fixo, pra não depender do fuso do ambiente de teste.
    expect(body.dueDate).toBe(combineDateAndTime("2026-08-17", "08:30"));
    expect(body).not.toHaveProperty("recurrenceTime");
    expect(body).not.toHaveProperty("recurrenceBaseDate");
  });

  it("sem recorrência, dueDate continua sendo enviado como data pura (sem horário combinado)", async () => {
    const onSuccess = vi.fn();
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Tarefa avulsa" },
    });
    fireEvent.change(screen.getByLabelText("Prazo"), {
      target: { value: "2026-08-17" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Criar tarefa" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/painel/tarefas",
    );
    const body = JSON.parse(call![1].body);
    expect(body.dueDate).toBe("2026-08-17");
  });

  it("recorrência sem prazo bloqueia o salvamento no client com mensagem clara", async () => {
    const onSuccess = vi.fn();
    render(
      <TarefaForm
        statusOptions={STATUS_OPTIONS}
        showClients={false}
        showAssignee={false}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Sem prazo" },
    });
    fireEvent.change(screen.getByLabelText("Recorrência"), {
      target: { value: "DAILY" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Criar tarefa" }));

    expect(
      await screen.findByText("Defina o prazo para ativar a recorrência."),
    ).toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(
      fetchMock.mock.calls.find(([url]) => url === "/api/painel/tarefas"),
    ).toBeUndefined();
  });
});
