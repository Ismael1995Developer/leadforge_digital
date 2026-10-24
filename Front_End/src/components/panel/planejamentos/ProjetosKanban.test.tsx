// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

/**
 * dnd-kit não mede nada no jsdom (sem layout, sem colisão). Aqui o DndContext
 * é substituído por um captador do `onDragEnd`: o teste dispara o "soltei o
 * card na coluna X" diretamente, que é a regra que importa.
 */
let dropHandler: ((e: unknown) => void) | null = null;
vi.mock("@dnd-kit/core", () => ({
  DndContext: ({
    children,
    onDragEnd,
  }: {
    children: React.ReactNode;
    onDragEnd: (e: unknown) => void;
  }) => {
    dropHandler = onDragEnd;
    return <div>{children}</div>;
  },
  DragOverlay: () => null,
  PointerSensor: class {},
  useSensor: () => ({}),
  useSensors: () => [],
  useDraggable: ({ disabled }: { disabled?: boolean }) => ({
    attributes: { "data-draggable": disabled ? "off" : "on" },
    listeners: {},
    setNodeRef: () => {},
    isDragging: false,
  }),
  useDroppable: () => ({ setNodeRef: () => {}, isOver: false }),
}));

import type { ProjectCardDTO } from "@backend/lib/planejamentos/workspace";
import { ProjetosKanban } from "./ProjetosKanban";
import { makeCard } from "./fixtures.test-utils";

const fetchMock = vi.fn();

function respond(body: unknown, status = 200) {
  return Promise.resolve({ ok: status < 400, status, json: async () => body });
}

function card(
  id: string,
  name: string,
  code: ProjectCardDTO["currentStage"] extends null ? never : string,
  number: number,
  overrides: Partial<ProjectCardDTO> = {},
): ProjectCardDTO {
  return makeCard({
    id,
    name,
    currentStage: {
      code: code as "DEVELOPMENT",
      label:
        code === "DEVELOPMENT" ? "Desenvolvimento" : "Testes internos / QA",
      status: "IN_PROGRESS",
      number,
    },
    ...overrides,
  });
}

const dev = card("p-dev", "Portal B2B", "DEVELOPMENT", 3);
const qa = card("p-qa", "Automação", "QA", 4);

function drop(projectId: string, column: string) {
  dropHandler?.({ active: { id: projectId }, over: { id: column } });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  dropHandler = null;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ProjetosKanban — colunas", () => {
  it("agrupa por etapa atual; concluído não vira coluna; legado tem coluna própria", () => {
    render(
      <ProjetosKanban
        projects={[
          dev,
          qa,
          makeCard({
            id: "p-legado",
            name: "Legado",
            currentStage: null,
            stageCount: 0,
            stageGate: null,
          }),
          makeCard({
            id: "p-done",
            name: "Concluído",
            overallStatus: "COMPLETED",
          }),
        ]}
        isAdmin
        onChanged={vi.fn()}
      />,
    );
    expect(
      within(screen.getByRole("region", { name: "Desenvolvimento" })).getByText(
        "Portal B2B",
      ),
    ).toBeVisible();
    expect(
      within(
        screen.getByRole("region", { name: "Testes internos / QA" }),
      ).getByText("Automação"),
    ).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Sem etapas" })).getByText(
        "Legado",
      ),
    ).toBeVisible();
    expect(screen.queryByText("Concluído")).toBeNull();
    expect(screen.getByText(/1 projeto concluído/)).toBeVisible();
  });

  it("colaborador não arrasta", () => {
    const { container } = render(
      <ProjetosKanban projects={[dev]} isAdmin={false} onChanged={vi.fn()} />,
    );
    expect(container.querySelector('[data-draggable="off"]')).not.toBeNull();
    expect(container.querySelector('[data-draggable="on"]')).toBeNull();
  });
});

describe("ProjetosKanban — arrastar", () => {
  it("para a próxima etapa: confirma e usa a rota de avanço", async () => {
    const onChanged = vi.fn();
    fetchMock.mockReturnValue(respond({ completedCode: "DEVELOPMENT" }));
    render(<ProjetosKanban projects={[dev]} isAdmin onChanged={onChanged} />);
    drop("p-dev", "QA");
    expect(await screen.findByText(/Concluir/)).toHaveTextContent(
      "Concluir Desenvolvimento e iniciar Testes internos / QA?",
    );
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Avançar" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/painel/planejamentos/p-dev/avancar-etapa",
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      stageCode: "DEVELOPMENT",
    });
  });

  it("para a etapa anterior: exige justificativa", async () => {
    const onChanged = vi.fn();
    fetchMock.mockReturnValue(respond({ reopenedCode: "DEVELOPMENT" }));
    render(<ProjetosKanban projects={[qa]} isAdmin onChanged={onChanged} />);
    drop("p-qa", "DEVELOPMENT");
    expect(await screen.findByLabelText("Justificativa *")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Justificativa *"), {
      target: { value: "faltou teste de integração" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Voltar etapa" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/painel/planejamentos/p-qa/voltar-etapa",
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      stageCode: "QA",
      reason: "faltou teste de integração",
    });
  });

  it("pular etapa é recusado na hora, sem chamar o servidor", async () => {
    render(<ProjetosKanban projects={[dev]} isAdmin onChanged={vi.fn()} />);
    drop("p-dev", "WARRANTY");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Só dá para mover uma etapa por vez",
    );
    expect(fetchMock).not.toHaveBeenCalled();
    // O card continua na coluna de origem.
    expect(
      within(screen.getByRole("region", { name: "Desenvolvimento" })).getByText(
        "Portal B2B",
      ),
    ).toBeVisible();
  });

  it("gate do servidor recusa: card fica onde estava e o motivo aparece", async () => {
    const onChanged = vi.fn();
    fetchMock.mockReturnValue(
      respond(
        {
          error:
            "Não é possível avançar: falta 1 tarefa obrigatória desta etapa.",
          code: "REQUIRED_TASKS_PENDING",
          remainingRequiredTasks: { count: 1, titles: ["Validar API"] },
        },
        409,
      ),
    );
    render(<ProjetosKanban projects={[dev]} isAdmin onChanged={onChanged} />);
    drop("p-dev", "QA");
    fireEvent.click(await screen.findByRole("button", { name: "Avançar" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("falta 1 tarefa obrigatória");
    expect(alert).toHaveTextContent("Validar API");
    expect(onChanged).not.toHaveBeenCalled();
    expect(
      within(screen.getByRole("region", { name: "Desenvolvimento" })).getByText(
        "Portal B2B",
      ),
    ).toBeVisible();
  });

  it("projeto sem etapas não é arrastável para etapa nenhuma", async () => {
    render(
      <ProjetosKanban
        projects={[
          makeCard({
            id: "p-legado",
            name: "Legado",
            currentStage: null,
            stageCount: 0,
            stageGate: null,
          }),
        ]}
        isAdmin
        onChanged={vi.fn()}
      />,
    );
    drop("p-legado", "PLANNING");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "inicialize as etapas padrão",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
