// @vitest-environment jsdom
/**
 * "Cancelar reunião" na sala (MeetingRoomModal) — ação distinta de
 * Minimizar (fecha o popup, a reunião continua) e de Encerrar (gera
 * tarefas). Cobre: visibilidade do botão por status, abertura da
 * confirmação, e o fluxo pós-sucesso (para o timer local, mostra toast,
 * sai da sala pelo fluxo existente — `onEnded`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
  within,
} from "@testing-library/react";
import { MeetingRoomModal } from "./MeetingRoomModal";
import type { MeetingDTO } from "@backend/lib/reunioes/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";

const stopMock = vi.fn().mockResolvedValue(undefined);
const startSoloMock = vi.fn().mockResolvedValue(undefined);
const useTaskTimerMock = vi.fn();
vi.mock("@backend/lib/tarefas/timer-context", () => ({
  useTaskTimer: () => useTaskTimerMock(),
}));

const toastSuccess = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: (...args: unknown[]) => toastSuccess(...args) },
}));

const SPACE = {
  id: "myfamily",
  name: "MyFamily",
  accent: { badge: "from-emerald-500 to-emerald-400" },
} as unknown as SpaceConfig;

function makeMeeting(overrides: Partial<MeetingDTO> = {}): MeetingDTO {
  return {
    id: "m1",
    tenantId: "leadforge",
    space: "myfamily",
    taskId: "task1",
    templateRef: "tpl1",
    title: "Reunião semanal",
    status: "IN_PROGRESS",
    answers: [],
    items: [],
    notes: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    durationSeconds: 0,
    createdById: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
    ...overrides,
  } as MeetingDTO;
}

/** Escopa ao card da confirmação — o rótulo "Cancelar reunião" existe tanto
 *  no botão que ABRE a confirmação (rodapé da sala) quanto no que CONFIRMA
 *  (rodapé do próprio modal de confirmação), que ficam no DOM ao mesmo
 *  tempo (modal aninhado, mesmo padrão de Modal.tsx). */
function confirmDialog() {
  const heading = screen.getByRole("heading", {
    name: "Cancelar esta reunião?",
  });
  return within(heading.closest(".rounded-2xl") as HTMLElement);
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  useTaskTimerMock.mockReturnValue({
    timers: [],
    isRunning: () => true, // já rodando — não dispara startSolo de novo
    executorOf: () => "HUMAN",
    secondsOf: () => 90,
    totalOf: () => undefined,
    start: vi.fn(),
    startSolo: startSoloMock,
    stop: stopMock,
    stopAll: vi.fn(),
    schedule: null,
    offReason: null,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("MeetingRoomModal — botão Cancelar reunião", () => {
  it("aparece no rodapé enquanto a reunião está IN_PROGRESS, junto de Encerrar e Minimizar", () => {
    render(
      <MeetingRoomModal
        space={SPACE}
        meeting={makeMeeting({ status: "IN_PROGRESS" })}
        onClose={vi.fn()}
        onEnded={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Cancelar reunião/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Encerrar reunião/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Minimizar" }),
    ).toBeInTheDocument();
  });

  it("não aparece quando a reunião não está IN_PROGRESS (ENDED)", () => {
    render(
      <MeetingRoomModal
        space={SPACE}
        meeting={makeMeeting({ status: "ENDED" })}
        onClose={vi.fn()}
        onEnded={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /Cancelar reunião/ }),
    ).not.toBeInTheDocument();
    // Encerrar/Minimizar continuam — cancelar é o único que se esconde.
    expect(
      screen.getByRole("button", { name: /Encerrar reunião/ }),
    ).toBeInTheDocument();
  });

  it("não aparece quando a reunião já está CANCELLED", () => {
    render(
      <MeetingRoomModal
        space={SPACE}
        meeting={makeMeeting({ status: "CANCELLED" })}
        onClose={vi.fn()}
        onEnded={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /Cancelar reunião/ }),
    ).not.toBeInTheDocument();
  });

  it("Cancelar/Encerrar ficam juntos num container com flex-wrap (mobile: os dois continuam acessíveis)", () => {
    render(
      <MeetingRoomModal
        space={SPACE}
        meeting={makeMeeting()}
        onClose={vi.fn()}
        onEnded={vi.fn()}
      />,
    );
    const cancelar = screen.getByRole("button", { name: /Cancelar reunião/ });
    const encerrar = screen.getByRole("button", { name: /Encerrar reunião/ });
    expect(cancelar.parentElement).toBe(encerrar.parentElement);
    expect(cancelar.parentElement?.className).toMatch(/flex-wrap/);
  });

  it("clicar em Cancelar reunião abre a confirmação com o texto correto (distinta de Minimizar/Encerrar)", () => {
    render(
      <MeetingRoomModal
        space={SPACE}
        meeting={makeMeeting()}
        onClose={vi.fn()}
        onEnded={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Cancelar reunião/ }));

    expect(
      screen.getByRole("heading", { name: "Cancelar esta reunião?" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("O tempo já registrado será preservado."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Nenhuma tarefa ou planejamento será gerado."),
    ).toBeInTheDocument();
  });

  it("Voltar na confirmação NÃO chama a API nem fecha a sala — só volta pro estado anterior", () => {
    render(
      <MeetingRoomModal
        space={SPACE}
        meeting={makeMeeting()}
        onClose={vi.fn()}
        onEnded={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Cancelar reunião/ }));
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));

    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/cancelar"),
      expect.anything(),
    );
    // Sala continua aberta, com o botão de cancelar disponível de novo.
    expect(
      screen.getByRole("button", { name: /Cancelar reunião/ }),
    ).toBeInTheDocument();
  });

  it("confirmar chama POST /cancelar; sucesso para o timer local, mostra toast e sai da sala (onEnded)", async () => {
    const onEnded = vi.fn();
    render(
      <MeetingRoomModal
        space={SPACE}
        meeting={makeMeeting({ id: "m42", taskId: "task42" })}
        onClose={vi.fn()}
        onEnded={onEnded}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Cancelar reunião/ }));
    fireEvent.click(
      confirmDialog().getByRole("button", { name: "Cancelar reunião" }),
    );

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/reunioes/m42/cancelar",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    await waitFor(() => expect(onEnded).toHaveBeenCalled());
    expect(stopMock).toHaveBeenCalledWith("task42");
    expect(toastSuccess).toHaveBeenCalledWith("Reunião cancelada.");
  });

  it("falha na API: mostra erro inline, NÃO chama onEnded nem toast de sucesso", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({
        error: "Reunião já encerrada não pode ser cancelada.",
      }),
    });
    const onEnded = vi.fn();
    render(
      <MeetingRoomModal
        space={SPACE}
        meeting={makeMeeting()}
        onClose={vi.fn()}
        onEnded={onEnded}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Cancelar reunião/ }));
    fireEvent.click(
      confirmDialog().getByRole("button", { name: "Cancelar reunião" }),
    );

    await waitFor(() =>
      expect(
        screen.getByText("Reunião já encerrada não pode ser cancelada."),
      ).toBeInTheDocument(),
    );
    expect(onEnded).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(stopMock).not.toHaveBeenCalled();
  });
});
