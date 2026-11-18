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
import { LancarHorasModal, type LancarHorasResult } from "./LancarHorasModal";

let fetchMock: ReturnType<typeof vi.fn>;

const BOARD_RESPONSE = {
  board: {
    BACKLOG: [{ id: "task-1", title: "Campanha de Dia das Mães" }],
    TODO: [{ id: "task-2", title: "Ajustar landing page" }],
  },
};
const TEAM_RESPONSE = {
  team: [
    { id: "user-1", name: "Colaborador Logado" },
    { id: "user-2", name: "Outra Pessoa" },
  ],
};

function mockFetchImplementation() {
  fetchMock.mockImplementation(async (url: string) => {
    if (url === "/api/painel/tarefas") {
      return { ok: true, json: async () => BOARD_RESPONSE };
    }
    if (url === "/api/painel/equipe") {
      return { ok: true, json: async () => TEAM_RESPONSE };
    }
    if (url.includes("/tempo/manual")) {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          entryId: "entry-1",
          seconds: 3600,
          regularSeconds: 3600,
          overtimeSeconds: 0,
          trackedSeconds: 3600,
        }),
      };
    }
    return { ok: true, json: async () => ({}) };
  });
}

async function fillValidForm() {
  fireEvent.change(screen.getByLabelText("Data"), {
    target: { value: "2026-05-20" },
  });
  fireEvent.change(screen.getByLabelText("Hora inicial"), {
    target: { value: "10:00" },
  });
  fireEvent.change(screen.getByLabelText("Hora final"), {
    target: { value: "11:00" },
  });
  fireEvent.change(screen.getByLabelText("Justificativa *"), {
    target: { value: "Trabalho executado offline" },
  });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  mockFetchImplementation();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("LancarHorasModal — permissão (colaborador vs. admin)", () => {
  it("colaborador comum não vê seletor de terceiro — executor é sempre o próprio", async () => {
    render(
      <LancarHorasModal
        taskId="task-1"
        taskTitle="Campanha de Dia das Mães"
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText("Colaborador")).not.toBeInTheDocument();
    // Tarefa fixa (veio via prop) também não deve ter seletor.
    expect(screen.queryByLabelText("Tarefa")).not.toBeInTheDocument();
    expect(screen.getByText("Campanha de Dia das Mães")).toBeInTheDocument();
  });

  it("admin vê o seletor de colaborador, carregado do Space ativo (/api/painel/equipe)", async () => {
    render(
      <LancarHorasModal
        taskId="task-1"
        taskTitle="Campanha de Dia das Mães"
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={true}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() =>
      // Feature-045.3: a equipe vem do cache do painel (useEquipe), que
      // repassa o `signal` do React Query para poder cancelar.
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/equipe",
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByText("Outra Pessoa")).toBeInTheDocument(),
    );
    // Default é o próprio usuário logado.
    expect(screen.getByLabelText("Colaborador")).toHaveValue("user-1");
  });

  it("colaborador comum: lançamento próprio não envia performedById no corpo", async () => {
    const onSaved = vi.fn();
    render(
      <LancarHorasModal
        taskId="task-1"
        taskTitle="Campanha de Dia das Mães"
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={false}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );

    await fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Lançar horas" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(([url]) =>
      String(url).includes("/tempo/manual"),
    );
    const body = JSON.parse(call![1].body);
    expect(body).not.toHaveProperty("performedById");
    expect(body.justification).toBe("Trabalho executado offline");
  });

  it("admin lançando para terceiro: envia performedById do colaborador selecionado", async () => {
    const onSaved = vi.fn();
    render(
      <LancarHorasModal
        taskId="task-1"
        taskTitle="Campanha de Dia das Mães"
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={true}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("Outra Pessoa")).toBeInTheDocument(),
    );
    fireEvent.change(screen.getByLabelText("Colaborador"), {
      target: { value: "user-2" },
    });
    await fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Lançar horas" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find(([url]) =>
      String(url).includes("/tempo/manual"),
    );
    const body = JSON.parse(call![1].body);
    expect(body.performedById).toBe("user-2");
  });
});

describe("LancarHorasModal — seletor de tarefa (Jornada, sem taskId fixo)", () => {
  it("sem taskId fixo, busca e lista as tarefas do Space ativo", async () => {
    render(
      <LancarHorasModal
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/painel/tarefas"),
    );
    await waitFor(() =>
      expect(screen.getByText("Ajustar landing page")).toBeInTheDocument(),
    );
  });

  it("exige selecionar uma tarefa antes de salvar", async () => {
    render(
      <LancarHorasModal
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("Ajustar landing page")).toBeInTheDocument(),
    );
    await fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Lançar horas" }));

    await waitFor(() =>
      expect(screen.getByText("Selecione a tarefa.")).toBeInTheDocument(),
    );
  });
});

describe("LancarHorasModal — validação e erros claros", () => {
  it("intervalo inválido (fim antes do início) é bloqueado no client, sem chamar o backend", async () => {
    render(
      <LancarHorasModal
        taskId="task-1"
        taskTitle="Tarefa"
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Data"), {
      target: { value: "2026-05-20" },
    });
    fireEvent.change(screen.getByLabelText("Hora inicial"), {
      target: { value: "11:00" },
    });
    fireEvent.change(screen.getByLabelText("Hora final"), {
      target: { value: "10:00" },
    });
    fireEvent.change(screen.getByLabelText("Justificativa *"), {
      target: { value: "Teste" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lançar horas" }));

    await waitFor(() =>
      expect(
        screen.getByText("A hora final precisa ser depois da hora inicial."),
      ).toBeInTheDocument(),
    );
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes("/tempo/manual"),
      ),
    ).toBe(false);
  });

  it("justificativa vazia é bloqueada no client", async () => {
    render(
      <LancarHorasModal
        taskId="task-1"
        taskTitle="Tarefa"
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Data"), {
      target: { value: "2026-05-20" },
    });
    fireEvent.change(screen.getByLabelText("Hora inicial"), {
      target: { value: "10:00" },
    });
    fireEvent.change(screen.getByLabelText("Hora final"), {
      target: { value: "11:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lançar horas" }));

    await waitFor(() =>
      expect(screen.getByText("Informe a justificativa.")).toBeInTheDocument(),
    );
  });

  it("sobreposição: mensagem do backend é exibida claramente", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/tempo/manual")) {
        return {
          ok: false,
          json: async () => ({
            error:
              "Já existe um lançamento de horas desse executor nesse intervalo.",
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    render(
      <LancarHorasModal
        taskId="task-1"
        taskTitle="Tarefa"
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Lançar horas" }));

    await waitFor(() =>
      expect(
        screen.getByText(
          "Já existe um lançamento de horas desse executor nesse intervalo.",
        ),
      ).toBeInTheDocument(),
    );
  });

  it("executor fora do Space: mensagem do backend é exibida claramente", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/tempo/manual")) {
        return {
          ok: false,
          json: async () => ({
            error: "Executor inválido: o usuário não tem acesso a este espaço.",
          }),
        };
      }
      if (url === "/api/painel/equipe") {
        return { ok: true, json: async () => TEAM_RESPONSE };
      }
      return { ok: true, json: async () => ({}) };
    });

    render(
      <LancarHorasModal
        taskId="task-1"
        taskTitle="Tarefa"
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={true}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Lançar horas" }));

    await waitFor(() =>
      expect(
        screen.getByText(
          "Executor inválido: o usuário não tem acesso a este espaço.",
        ),
      ).toBeInTheDocument(),
    );
  });

  it("falta de permissão (colaborador tentando terceiro via forjadura): mensagem do backend é exibida", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/tempo/manual")) {
        return {
          ok: false,
          json: async () => ({
            error: "Você não tem permissão para lançar horas de outro usuário.",
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    render(
      <LancarHorasModal
        taskId="task-1"
        taskTitle="Tarefa"
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Lançar horas" }));

    await waitFor(() =>
      expect(
        screen.getByText(
          "Você não tem permissão para lançar horas de outro usuário.",
        ),
      ).toBeInTheDocument(),
    );
  });
});

describe("LancarHorasModal — sucesso", () => {
  it("chama onSaved com os valores calculados pelo backend (não recalculados no client)", async () => {
    let saved: LancarHorasResult | undefined;
    render(
      <LancarHorasModal
        taskId="task-1"
        taskTitle="Tarefa"
        currentUserId="user-1"
        currentUserName="Colaborador Logado"
        isAdmin={false}
        onClose={vi.fn()}
        onSaved={(result) => {
          saved = result;
        }}
      />,
    );
    await fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Lançar horas" }));

    await waitFor(() => expect(saved).toBeDefined());
    expect(saved).toMatchObject({
      taskId: "task-1",
      entryId: "entry-1",
      seconds: 3600,
      regularSeconds: 3600,
      overtimeSeconds: 0,
      trackedSeconds: 3600,
    });
  });
});
