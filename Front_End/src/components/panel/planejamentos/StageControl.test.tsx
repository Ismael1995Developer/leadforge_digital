// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import type { ProjectCardDTO } from "@backend/lib/planejamentos/workspace";
import { StageControl } from "./StageControl";
import { StageHistory } from "./StageHistory";
import { ProjetoTarefasTab } from "./ProjetoTarefasTab";
import { makeCard, makeStages } from "./fixtures.test-utils";

const fetchMock = vi.fn();

function respond(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status < 400,
    status,
    json: async () => body,
  });
}

function planning(overrides: Partial<ProjectCardDTO> = {}) {
  return makeCard({
    currentStage: {
      code: "PLANNING",
      label: "Planejamento técnico",
      status: "IN_PROGRESS",
      number: 2,
    },
    stageGate: { requiredTotal: 4, requiredDone: 3, requiredOpen: 0 },
    ...overrides,
  });
}

function lastBody(url: string) {
  const call = fetchMock.mock.calls.find(([u]) => u === url);
  return call ? JSON.parse(call[1].body) : undefined;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("StageControl — etapa atual e avanço", () => {
  it.each(["QA", "BETA"] as const)(
    "%s: concluída sem aprovação continua bloqueada na interface",
    (code) => {
      render(
        <StageControl
          project={makeCard({
            currentStage: {
              code,
              label: code,
              status: "IN_PROGRESS",
              number: code === "QA" ? 4 : 5,
            },
            stageGate: {
              requiredTotal: 1,
              requiredDone: 1,
              requiredOpen: 1,
              remaining: {
                count: 1,
                titles: ["Validar login"],
                stageCode: code,
                breakdown: {
                  open: 0,
                  noResult: 0,
                  rejected: code === "QA" ? 1 : 0,
                  changesRequested: code === "BETA" ? 1 : 0,
                },
              },
            },
          })}
          stages={makeStages(code)}
          pendingRequiredTitles={["Validar login"]}
          isAdmin
          onChanged={vi.fn()}
        />,
      );
      expect(
        screen.getByRole("button", { name: /Próxima etapa/ }),
      ).toBeDisabled();
      expect(
        screen.getByText(
          code === "QA"
            ? "Há testes obrigatórios pendentes ou reprovados."
            : "Há validações obrigatórias pendentes ou com ajustes solicitados.",
        ),
      ).toBeVisible();
      expect(screen.getByText("Validar login")).toBeVisible();
    },
  );

  it("etapa em destaque, 'Etapa 2 de 7' e progresso das obrigatórias", () => {
    render(
      <StageControl
        project={planning()}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={[]}
        isAdmin
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByText("Planejamento técnico")).toBeVisible();
    expect(screen.getByText("Etapa 2 de 7")).toBeVisible();
    expect(
      screen.getByText("3/4 tarefas obrigatórias concluídas."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /Próxima etapa/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Voltar/ })).toBeEnabled();
  });

  it("PLANNING com Client aguardando aprovação: sem avanço manual e com a explicação", () => {
    render(
      <StageControl
        project={planning({ client: { id: "c1", companyName: "Cliente" } })}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={[]}
        awaitingClientApproval
        isAdmin
        onChanged={vi.fn()}
      />,
    );
    const next = screen.getByRole("button", { name: /Próxima etapa/ });
    expect(next).toBeDisabled();
    expect(next).toHaveAttribute("aria-describedby", "stage-client-approval");
    expect(screen.getByText("Aguardando aprovação do cliente.")).toBeVisible();
    expect(
      screen.getByText(/Desenvolvimento inicia automaticamente/),
    ).toBeVisible();
    fireEvent.click(next);
    expect(screen.queryByRole("button", { name: "Avançar" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("confirma e avança pela rota com a etapa atual; recarrega só após sucesso", async () => {
    const onChanged = vi.fn();
    fetchMock.mockReturnValue(respond({ completedCode: "PLANNING" }));
    render(
      <StageControl
        project={planning()}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={[]}
        isAdmin
        onChanged={onChanged}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Próxima etapa/ }));
    expect(screen.getByText(/Concluir/).closest("p")).toHaveTextContent(
      "Concluir Planejamento técnico e iniciar Desenvolvimento?",
    );
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Avançar" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(lastBody("/api/painel/planejamentos/plan-1/avancar-etapa")).toEqual({
      stageCode: "PLANNING",
    });
  });

  it("bloqueado: botão com cadeado e lista do que falta", () => {
    render(
      <StageControl
        project={planning({
          stageGate: { requiredTotal: 4, requiredDone: 3, requiredOpen: 1 },
        })}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={["Validar API"]}
        isAdmin
        onChanged={vi.fn()}
      />,
    );
    const next = screen.getByRole("button", { name: /Próxima etapa/ });
    expect(next).toBeDisabled();
    expect(screen.getByLabelText("bloqueado")).toBeInTheDocument();
    expect(screen.getByText("Falta 1 tarefa obrigatória.")).toBeVisible();
    expect(screen.getByText("Validar API")).toBeVisible();
  });

  it("servidor recusa pelo gate: mostra as tarefas e não recarrega", async () => {
    const onChanged = vi.fn();
    fetchMock.mockReturnValue(
      respond(
        {
          error:
            "Não é possível avançar: faltam 2 tarefas obrigatórias desta etapa.",
          code: "REQUIRED_TASKS_PENDING",
          remainingRequiredTasks: {
            count: 2,
            titles: ["Validar API", "Executar testes"],
          },
        },
        409,
      ),
    );
    render(
      <StageControl
        project={planning()}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={[]}
        isAdmin
        onChanged={onChanged}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Próxima etapa/ }));
    fireEvent.click(screen.getByRole("button", { name: "Avançar" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("faltam 2 tarefas obrigatórias");
    expect(alert).toHaveTextContent("Validar API");
    expect(alert).toHaveTextContent("Executar testes");
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe("StageControl — voltar etapa", () => {
  it("exige justificativa e envia etapa atual + motivo", async () => {
    const onChanged = vi.fn();
    fetchMock.mockReturnValue(respond({ reopenedCode: "PLANNING" }));
    render(
      <StageControl
        project={makeCard({
          currentStage: {
            code: "QA",
            label: "Testes internos / QA",
            status: "IN_PROGRESS",
            number: 4,
          },
        })}
        stages={makeStages("QA")}
        pendingRequiredTitles={[]}
        isAdmin
        onChanged={onChanged}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Voltar/ }));
    expect(screen.getByText(/Voltar de/).closest("p")).toHaveTextContent(
      "Voltar de Testes internos / QA para Desenvolvimento?",
    );
    const confirmar = screen.getByRole("button", { name: "Voltar etapa" });
    expect(confirmar).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Justificativa *"), {
      target: { value: "   " },
    });
    expect(confirmar).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Justificativa *"), {
      target: { value: "revisão do escopo" },
    });
    fireEvent.click(confirmar);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(lastBody("/api/painel/planejamentos/plan-1/voltar-etapa")).toEqual({
      stageCode: "QA",
      reason: "revisão do escopo",
    });
  });

  it("da Garantia para o Beta avisa que a garantia é encerrada", () => {
    render(
      <StageControl
        project={makeCard({
          currentStage: {
            code: "WARRANTY",
            label: "Garantia",
            status: "IN_PROGRESS",
            number: 6,
          },
          overallStatus: "IN_WARRANTY",
        })}
        stages={makeStages("WARRANTY")}
        pendingRequiredTitles={[]}
        isAdmin
        onChanged={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Voltar/ }));
    expect(screen.getByText(/encerra a janela de garantia/)).toBeVisible();
  });
});

describe("StageControl — permissões e legado", () => {
  it("colaborador vê a etapa, sem ações", () => {
    render(
      <StageControl
        project={planning()}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={[]}
        isAdmin={false}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByText("Etapa 2 de 7")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("projeto sem etapas: não fica só 'Sem etapas' — admin inicializa", async () => {
    const onChanged = vi.fn();
    fetchMock.mockReturnValue(respond({ stageCount: 7 }));
    const project = makeCard({
      currentStage: null,
      stageCount: 0,
      stageGate: null,
    });
    const { unmount } = render(
      <StageControl
        project={project}
        stages={[]}
        pendingRequiredTitles={[]}
        isAdmin={false}
        onChanged={onChanged}
      />,
    );
    expect(screen.getByText("Projeto sem etapas")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();

    render(
      <StageControl
        project={project}
        stages={[]}
        pendingRequiredTitles={[]}
        isAdmin
        onChanged={onChanged}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Inicializar etapas padrão" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Inicializar" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/planejamentos/plan-1/inicializar-etapas",
      expect.objectContaining({ method: "POST" }),
    );
  });
});

describe("StageHistory", () => {
  it("de → para, autor e motivo do retorno", () => {
    render(
      <StageHistory
        stages={makeStages("DEVELOPMENT")}
        transitions={[
          {
            id: "t3",
            kind: "FORWARD",
            fromCode: "PLANNING",
            toCode: "DEVELOPMENT",
            reason: null,
            actorName: "Ismael",
            createdAt: "2026-09-19T15:00:00.000Z",
          },
          {
            id: "t2",
            kind: "BACKWARD",
            fromCode: "DEVELOPMENT",
            toCode: "PLANNING",
            reason: "revisão do escopo",
            actorName: "Ismael",
            createdAt: "2026-09-18T15:00:00.000Z",
          },
        ]}
      />,
    );
    const itens = screen.getAllByRole("listitem");
    expect(itens[0]).toHaveTextContent(
      "Planejamento técnico → Desenvolvimento",
    );
    expect(itens[1]).toHaveTextContent(
      "Desenvolvimento → Planejamento técnico",
    );
    expect(itens[1]).toHaveTextContent("Motivo: revisão do escopo");
    expect(itens[1]).toHaveTextContent("Ismael");
  });
});

describe("ProjetoTarefasTab — classificação", () => {
  const task = {
    id: "t1",
    title: "Tarefa antiga",
    status: "TODO" as const,
    assigneeName: null,
    estimatedMinutes: null,
    trackedSeconds: 0,
    dueDate: null,
    projectPlanStageId: null,
    requiredForStageCompletion: false,
    stageOutcome: null,
    retestOfTaskId: null,
    activeRetestTaskId: null,
  };

  it("admin tira a tarefa de 'Sem etapa'; obrigatória só com etapa", async () => {
    const onClassify = vi.fn().mockResolvedValue(null);
    render(
      <ProjetoTarefasTab
        stages={makeStages("DEVELOPMENT")}
        tasks={[task]}
        canCreate={false}
        onCreateInStage={vi.fn()}
        canClassify
        onClassify={onClassify}
      />,
    );
    expect(
      screen.getByRole("checkbox", { name: /Obrigatória para concluir/ }),
    ).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Etapa de Tarefa antiga"), {
      target: { value: "stage-DEVELOPMENT" },
    });
    await waitFor(() =>
      expect(onClassify).toHaveBeenCalledWith("t1", {
        projectPlanStageId: "stage-DEVELOPMENT",
      }),
    );
  });

  it("colaborador vê o selo 'Obrigatória', sem controles", () => {
    render(
      <ProjetoTarefasTab
        stages={makeStages("DEVELOPMENT")}
        tasks={[
          {
            ...task,
            projectPlanStageId: "stage-DEVELOPMENT",
            requiredForStageCompletion: true,
            stageOutcome: null,
            retestOfTaskId: null,
            activeRetestTaskId: null,
          },
        ]}
        canCreate={false}
        onCreateInStage={vi.fn()}
      />,
    );
    expect(screen.getByText("Obrigatória")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("StageControl — cancelamento", () => {
  const cancelled = (reason: string | null = "Cliente desistiu") =>
    planning({
      overallStatus: "CANCELLED",
      stageGate: null,
      cancellation: { cancelledAt: "2026-10-07T15:00:00.000Z", reason },
    });

  it("exige motivo e cancela pela rota; 'Voltar' fecha sem cancelar", async () => {
    const onChanged = vi.fn();
    fetchMock.mockReturnValue(respond({ cancelledTaskCount: 2 }));
    render(
      <StageControl
        project={planning()}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={[]}
        isAdmin
        onChanged={onChanged}
      />,
    );

    // Com o diálogo aberto, o botão dele é o último com o mesmo nome (o
    // cabeçalho também tem "Voltar" e "Cancelar projeto").
    const last = (name: string) =>
      screen.getAllByRole("button", { name }).at(-1)!;

    fireEvent.click(screen.getByRole("button", { name: "Cancelar projeto" }));
    expect(screen.getByLabelText("Motivo *")).toBeVisible();
    fireEvent.click(last("Voltar"));
    expect(screen.queryByLabelText("Motivo *")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancelar projeto" }));
    const confirmar = last("Cancelar projeto");
    expect(confirmar).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motivo *"), {
      target: { value: "cliente desistiu" },
    });
    fireEvent.click(confirmar);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(lastBody("/api/painel/planejamentos/plan-1/cancelar")).toEqual({
      reason: "cliente desistiu",
    });
  });

  it("projeto concluído não oferece cancelar", () => {
    render(
      <StageControl
        project={planning({ overallStatus: "COMPLETED", stageGate: null })}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={[]}
        isAdmin
        onChanged={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Cancelar projeto" }),
    ).toBeNull();
  });

  it("cancelado: aviso com motivo e etapa; sem avançar nem voltar", () => {
    render(
      <StageControl
        project={cancelled()}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={[]}
        isAdmin
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByText("Cancelado")).toBeVisible();
    expect(screen.getByText("Motivo: Cliente desistiu")).toBeVisible();
    expect(screen.getByText(/parou em Planejamento técnico/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Próxima etapa/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Voltar$/ })).toBeNull();
  });

  it("reativar e excluir chamam as rotas; excluir sai da tela", async () => {
    const onChanged = vi.fn();
    const onDeleted = vi.fn();
    fetchMock.mockReturnValue(respond({ ok: true }));
    render(
      <StageControl
        project={cancelled()}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={[]}
        isAdmin
        onChanged={onChanged}
        onDeleted={onDeleted}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Reativar projeto/ }));
    fireEvent.click(screen.getByRole("button", { name: "Reativar" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/planejamentos/plan-1/reativar",
      expect.objectContaining({ method: "POST" }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Excluir projeto/ }));
    fireEvent.click(
      screen.getAllByRole("button", { name: "Excluir projeto" }).at(-1)!,
    );
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/planejamentos/plan-1",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("colaborador vê o aviso de cancelado, sem ações", () => {
    render(
      <StageControl
        project={cancelled(null)}
        stages={makeStages("PLANNING")}
        pendingRequiredTitles={[]}
        isAdmin={false}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByText("Cancelado")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("StageHistory — cancelamento", () => {
  it("mostra cancelado (com motivo) e reativado", () => {
    render(
      <StageHistory
        stages={makeStages("PLANNING")}
        transitions={[
          {
            id: "t2",
            kind: "REACTIVATE",
            fromCode: null,
            toCode: "PLANNING",
            reason: null,
            actorName: "Ana",
            createdAt: "2026-10-08T12:00:00.000Z",
          },
          {
            id: "t1",
            kind: "CANCEL",
            fromCode: "PLANNING",
            toCode: null,
            reason: "Cliente pausou",
            actorName: "Ana",
            createdAt: "2026-10-07T12:00:00.000Z",
          },
        ]}
      />,
    );
    expect(
      screen.getByText("Projeto cancelado (em Planejamento técnico)"),
    ).toBeVisible();
    expect(screen.getByText("Motivo: Cliente pausou")).toBeVisible();
    expect(
      screen.getByText("Projeto reativado (Planejamento técnico)"),
    ).toBeVisible();
  });
});
