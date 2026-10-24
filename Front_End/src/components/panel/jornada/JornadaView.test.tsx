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
import type { JornadaDTO, JornadaSession } from "@backend/lib/jornada/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";

vi.mock("@frontend/components/panel/tarefas/LancarHorasModal", () => ({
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

/** Meio-dia em America/Sao_Paulo (UTC-3), como instante UTC explícito — o
 *  preset "semana" (JornadaView.presetRange) resolve "hoje" via `new Date()`
 *  no fuso do processo. CI roda em UTC, não em America/Sao_Paulo; sem fixar
 *  o relógio, o teste depende de rodar durante a semana 24–30/ago/2026
 *  hardcoded no fixture `dtoWithDays`, e quebra sempre que o calendário real
 *  vira a semana (mesma técnica de `spNoon`/`spInstant` já usada em
 *  DateShortcuts.test.tsx/TarefaForm.dateShortcuts.test.tsx). `month` é
 *  1-indexado. */
function spNoon(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 15, 0, 0));
}

let fetchMock: ReturnType<typeof vi.fn>;

const SPACE = {
  id: "marketing",
  accent: { text: "text-orange-400", badge: "from-orange-500 to-orange-400" },
} as unknown as SpaceConfig;

const SPACE_MYFAMILY = {
  id: "myfamily",
  name: "MyFamily",
  accent: {
    text: "text-emerald-400",
    badge: "from-emerald-500 to-emerald-400",
  },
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
    weeklyTargetInPeriod: false,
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

function mockFetchImplementation(dto: JornadaDTO = jornadaResponse()) {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/painel/jornada?")) {
      return { ok: true, json: async () => ({ jornada: dto }) };
    }
    return { ok: true, json: async () => ({}) };
  });
}

/** Mesma base de `jornadaResponse()`, mas com período 24–30/08/2026 (o
 *  período do relatório real citado na auditoria) e `byDay` customizável —
 *  usado pelos testes de UX abaixo (nome/período visível, mensagem de vazio). */
function dtoWithDays(byDay: JornadaDTO["byDay"]): JornadaDTO {
  return {
    ...jornadaResponse(),
    from: "2026-08-24",
    to: "2026-08-30",
    byDay,
  };
}

async function renderJornadaWith(
  dto: JornadaDTO,
  props: Partial<{
    space: SpaceConfig;
    currentUserId: string;
    currentUserName: string;
    currentUserEmail: string;
    isAdmin: boolean;
  }> = {},
) {
  mockFetchImplementation(dto);
  render(
    <JornadaView
      space={SPACE}
      currentUserId="user-1"
      currentUserName="Colaborador Logado"
      currentUserEmail="colaborador@example.com"
      isAdmin={false}
      {...props}
    />,
  );
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: /Evolução diária/ }),
    ).toBeInTheDocument(),
  );
}

beforeEach(() => {
  vi.setSystemTime(spNoon(2026, 8, 26)); // quarta-feira, dentro de 24–30/08/2026
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  mockFetchImplementation();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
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

// Auditoria "Evolução diária" (Space MyFamily) — a seção precisa deixar
// explícito QUEM/QUAL período está sendo visualizado, e a mensagem de "sem
// dados" precisa nomear a pessoa/equipe (nunca um texto genérico que sugira
// ausência de dado quando na verdade é só outro filtro).
describe("JornadaView — Evolução diária mostra o filtro visualizado (nome + período)", () => {
  it("filtro individual: mostra 'Nome · DD/MM/YYYY a DD/MM/YYYY' na seção", async () => {
    const days = [
      {
        date: "2026-08-24",
        day: 24,
        humanSeconds: 3600,
        assistedSeconds: 0,
        totalSeconds: 3600,
      },
      {
        date: "2026-08-25",
        day: 25,
        humanSeconds: 0,
        assistedSeconds: 0,
        totalSeconds: 0,
      },
    ];
    await renderJornadaWith(dtoWithDays(days), {
      currentUserName: "Ismael Correia",
    });

    const section = screen
      .getByRole("heading", { name: /Evolução diária/ })
      .closest("div.rounded-2xl") as HTMLElement;
    expect(
      within(section).getByText("Ismael Correia · 24/08/2026 a 30/08/2026"),
    ).toBeInTheDocument();
  });

  it("filtro individual sem apontamento: mensagem de vazio nomeia a pessoa, não um texto genérico", async () => {
    const days = [
      {
        date: "2026-08-24",
        day: 24,
        humanSeconds: 0,
        assistedSeconds: 0,
        totalSeconds: 0,
      },
    ];
    await renderJornadaWith(dtoWithDays(days), {
      currentUserName: "Ismael Correia",
    });

    expect(
      screen.getByText(
        "Nenhum apontamento de jornada para Ismael Correia neste período.",
      ),
    ).toBeInTheDocument();
  });

  it("consolidado (admin, sem colaborador selecionado): mostra 'Equipe MyFamily' e mensagem de vazio consolidada", async () => {
    const days = [
      {
        date: "2026-08-24",
        day: 24,
        humanSeconds: 0,
        assistedSeconds: 0,
        totalSeconds: 0,
      },
    ];
    await renderJornadaWith(dtoWithDays(days), {
      space: SPACE_MYFAMILY,
      isAdmin: true,
    });

    expect(
      screen.getByText("Equipe MyFamily · 24/08/2026 a 30/08/2026"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Nenhum apontamento de jornada da Equipe MyFamily neste período.",
      ),
    ).toBeInTheDocument();
  });

  it("botões de baixar/enviar relatório exibem o mesmo nome e período da Evolução diária", async () => {
    const days = [
      {
        date: "2026-08-24",
        day: 24,
        humanSeconds: 3600,
        assistedSeconds: 0,
        totalSeconds: 3600,
      },
    ];
    await renderJornadaWith(dtoWithDays(days), {
      currentUserName: "Ismael Correia",
    });

    expect(
      screen.getByRole("button", { name: "Baixar relatório" }),
    ).toHaveAttribute(
      "title",
      "Baixar relatório de Ismael Correia · 24/08/2026 a 30/08/2026",
    );
    expect(
      screen.getByRole("button", { name: "Enviar por e-mail" }),
    ).toHaveAttribute(
      "title",
      "Enviar por e-mail o relatório de Ismael Correia · 24/08/2026 a 30/08/2026",
    );
  });

  it("painel de envio por e-mail mostra o mesmo período visível na Evolução diária", async () => {
    const days = [
      {
        date: "2026-08-24",
        day: 24,
        humanSeconds: 3600,
        assistedSeconds: 0,
        totalSeconds: 3600,
      },
    ];
    await renderJornadaWith(dtoWithDays(days), {
      currentUserName: "Ismael Correia",
    });

    fireEvent.click(screen.getByRole("button", { name: "Enviar por e-mail" }));

    expect(
      screen.getByText("Ismael Correia · 24/08/2026 a 30/08/2026", {
        selector: "span.font-medium",
      }),
    ).toBeInTheDocument();
  });
});

// A meta semanal é sempre a da semana ATUAL: num período que não inclui hoje
// ela não pode aparecer como se fosse do período filtrado.
describe("JornadaView — meta semanal só quando o período inclui hoje", () => {
  const target = {
    weeklyTargetMinutes: 2640,
    workedWeekMinutes: 1200,
    remainingMinutes: 1440,
    completionPercent: 45,
    overtimeAgainstWeeklyTargetMinutes: 0,
    targetStatus: "ON_TRACK" as const,
  };
  function dtoWithTarget(weeklyTargetInPeriod: boolean): JornadaDTO {
    return {
      ...dtoWithDays([]),
      ...target,
      weeklyTargetInPeriod,
      byUser: [
        {
          userId: "user-1",
          name: "Colaborador Logado",
          totalSeconds: 3600,
          regularSeconds: 3600,
          overtimeSeconds: 0,
          unclassifiedSeconds: 0,
          taskCount: 1,
          sessionCount: 1,
          ...target,
        },
      ],
    };
  }

  it("período que inclui hoje: mostra o cartão e o resumo por pessoa", async () => {
    await renderJornadaWith(dtoWithTarget(true));
    expect(
      screen.getByRole("heading", { name: /Meta semanal/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Meta 44h · 45%/)).toBeInTheDocument();
  });

  it("período passado: esconde o cartão e o resumo por pessoa", async () => {
    await renderJornadaWith(dtoWithTarget(false));
    expect(
      screen.queryByRole("heading", { name: /Meta semanal/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Meta 44h/)).not.toBeInTheDocument();
  });
});
