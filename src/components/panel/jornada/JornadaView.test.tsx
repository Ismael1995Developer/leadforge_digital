// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";
import { JornadaView } from "./JornadaView";
import type { JornadaDTO, JornadaSession } from "@/lib/jornada/types";
import type { SpaceConfig } from "@/lib/spaces/config";

vi.mock("@/components/panel/tarefas/LancarHorasModal", () => ({
  LancarHorasModal: ({
    onSaved,
    onClose,
  }: {
    onSaved: () => void;
    onClose: () => void;
  }) => (
    <div data-testid="lancar-horas-modal">
      <button type="button" onClick={onSaved}>
        mock-salvar-lancamento
      </button>
      <button type="button" onClick={onClose}>
        mock-fechar-lancamento
      </button>
    </div>
  ),
}));

vi.mock("./EditarSessaoModal", () => ({
  EditarSessaoModal: ({
    session,
    onSaved,
    onClose,
  }: {
    session: JornadaSession;
    onSaved: () => void;
    onClose: () => void;
  }) => (
    <div data-testid="editar-sessao-modal">
      <span>corrigindo {session.id}</span>
      <button type="button" onClick={onSaved}>
        mock-salvar-correcao
      </button>
      <button type="button" onClick={onClose}>
        mock-fechar-correcao
      </button>
    </div>
  ),
}));

let fetchMock: ReturnType<typeof vi.fn>;

const SPACE = {
  id: "marketing",
  accent: { text: "text-orange-400", badge: "from-orange-500 to-orange-400" },
} as unknown as SpaceConfig;

const SESSIONS: JornadaSession[] = [
  {
    id: "entry-self",
    taskId: "task-1",
    taskTitle: "Campanha de Dia das Mães",
    executor: "HUMAN",
    startedAt: "2026-05-20T13:00:00.000Z",
    endedAt: "2026-05-20T14:00:00.000Z",
    seconds: 3600,
    autoStopped: false,
    edited: false,
    editReason: null,
    regularSeconds: 3600,
    overtimeSeconds: 0,
    origin: "MANUAL",
    performedById: "user-1",
    performedByName: "Colaborador Logado",
    createdByName: null,
  },
  {
    id: "entry-legacy",
    taskId: "task-1",
    taskTitle: "Campanha de Dia das Mães",
    executor: "HUMAN",
    startedAt: "2026-05-19T13:00:00.000Z",
    endedAt: "2026-05-19T14:00:00.000Z",
    seconds: 3600,
    autoStopped: false,
    edited: false,
    editReason: null,
    regularSeconds: null,
    overtimeSeconds: null,
    origin: null,
    performedById: "user-1",
    performedByName: "Colaborador Logado",
    createdByName: null,
  },
  {
    id: "entry-delegado",
    taskId: "task-2",
    taskTitle: "Ajustar landing page",
    executor: "HUMAN",
    startedAt: "2026-05-18T13:00:00.000Z",
    endedAt: "2026-05-18T15:00:00.000Z",
    seconds: 7200,
    autoStopped: false,
    edited: false,
    editReason: null,
    regularSeconds: 6600,
    overtimeSeconds: 600,
    origin: "MANUAL",
    performedById: "user-2",
    performedByName: "Outra Pessoa",
    createdByName: "Admin Nome",
  },
  {
    id: "entry-ai",
    taskId: "task-2",
    taskTitle: "Ajustar landing page",
    executor: "AI",
    startedAt: "2026-05-18T09:00:00.000Z",
    endedAt: "2026-05-18T09:30:00.000Z",
    seconds: 1800,
    autoStopped: false,
    edited: false,
    editReason: null,
    regularSeconds: null,
    overtimeSeconds: null,
    origin: null,
    performedById: null,
    performedByName: null,
    createdByName: null,
  },
];

function jornadaResponse(): JornadaDTO {
  return {
    from: "2026-05-18",
    to: "2026-05-20",
    totalSeconds: 14400,
    humanSeconds: 12600,
    humanRegularSeconds: 10200,
    humanOvertimeSeconds: 600,
    humanUnclassifiedSeconds: 3600,
    assistedSeconds: 1800,
    estimatedSeconds: 0,
    weeklyTargetMinutes: null,
    workedWeekMinutes: 0,
    remainingMinutes: null,
    completionPercent: null,
    overtimeAgainstWeeklyTargetMinutes: null,
    targetStatus: "NO_TARGET",
    byExecutor: [],
    byUser: [],
    byDay: [],
    byTask: [],
    sessions: SESSIONS,
    taskCount: 2,
    sessionCount: SESSIONS.length,
    daysWithWork: 3,
  };
}

function mockFetchImplementation() {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/painel/jornada?")) {
      return { ok: true, json: async () => ({ jornada: jornadaResponse() }) };
    }
    return { ok: true, json: async () => ({}) };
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

async function renderView() {
  render(
    <JornadaView
      space={SPACE}
      currentUserId="user-1"
      currentUserName="Colaborador Logado"
      currentUserEmail="colaborador@example.com"
      isAdmin={false}
    />,
  );
  await waitFor(() =>
    expect(screen.getByText("Não classificado")).toBeInTheDocument(),
  );
}

/** Escopo restrito à seção "Sessões" — evita colidir com o mesmo texto no KPI. */
function sessionsSection(): HTMLElement {
  const heading = screen.getByRole("heading", { name: /Sessões/ });
  return heading.closest("div.rounded-2xl") as HTMLElement;
}

describe("JornadaView — histórico de sessões", () => {
  it("mostra origem Timer/Manual só quando conhecida; legado (origin null) não exibe chip", async () => {
    await renderView();
    const section = sessionsSection();

    // 2 das 3 sessões HUMAN têm origin "MANUAL"; a legada tem origin null.
    expect(within(section).getAllByText("Manual")).toHaveLength(2);
    expect(within(section).queryByText("Timer")).not.toBeInTheDocument();
  });

  it("mostra Normal/Extra para sessões classificadas e 'Não classificado' para legado sem snapshot", async () => {
    await renderView();
    const section = sessionsSection();

    expect(within(section).getByText("Normal 1h")).toBeInTheDocument();
    expect(within(section).getByText("Não classificado")).toBeInTheDocument();
    expect(within(section).getByText(/Normal 1h 50min/)).toBeInTheDocument();
    expect(within(section).getByText(/Extra 10min/)).toBeInTheDocument();
  });

  it("mostra 'registrado por' somente quando o registrante difere do executor", async () => {
    await renderView();
    const section = sessionsSection();

    expect(
      within(section).getByText("registrado por Admin Nome"),
    ).toBeInTheDocument();
    // A sessão lançada pelo próprio executor não deve ter esse texto associado a ela.
    const rows = within(section).getAllByText(/registrado por/);
    expect(rows).toHaveLength(1);
  });

  it("botão Corrigir aparece só para sessões HUMAN, nunca para AI/SYSTEM/MONITORING", async () => {
    await renderView();

    const corrigirButtons = screen.getAllByRole("button", {
      name: "Corrigir sessão",
    });
    // 3 sessões HUMAN, 1 AI — só as HUMAN têm o botão.
    expect(corrigirButtons).toHaveLength(3);
  });
});

describe("JornadaView — lançar horas e correção atualizam a jornada", () => {
  it("abre o modal de lançamento e recarrega a jornada após salvar com sucesso", async () => {
    await renderView();
    const callsBefore = fetchMock.mock.calls.filter(([url]) =>
      String(url).startsWith("/api/painel/jornada?"),
    ).length;

    fireEvent.click(screen.getByRole("button", { name: "Lançar horas" }));
    expect(screen.getByTestId("lancar-horas-modal")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "mock-salvar-lancamento" }),
    );

    await waitFor(() => {
      const callsAfter = fetchMock.mock.calls.filter(([url]) =>
        String(url).startsWith("/api/painel/jornada?"),
      ).length;
      expect(callsAfter).toBe(callsBefore + 1);
    });
    // Modal fecha só com sucesso.
    expect(screen.queryByTestId("lancar-horas-modal")).not.toBeInTheDocument();
  });

  it("abre o modal de correção na sessão certa e recarrega a jornada após salvar", async () => {
    await renderView();
    const corrigirButtons = screen.getAllByRole("button", {
      name: "Corrigir sessão",
    });
    fireEvent.click(corrigirButtons[0]);

    expect(screen.getByTestId("editar-sessao-modal")).toBeInTheDocument();

    const callsBefore = fetchMock.mock.calls.filter(([url]) =>
      String(url).startsWith("/api/painel/jornada?"),
    ).length;

    fireEvent.click(
      screen.getByRole("button", { name: "mock-salvar-correcao" }),
    );

    await waitFor(() => {
      const callsAfter = fetchMock.mock.calls.filter(([url]) =>
        String(url).startsWith("/api/painel/jornada?"),
      ).length;
      expect(callsAfter).toBe(callsBefore + 1);
    });
    expect(screen.queryByTestId("editar-sessao-modal")).not.toBeInTheDocument();
  });
});
