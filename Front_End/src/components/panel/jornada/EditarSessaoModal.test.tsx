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
import { EditarSessaoModal } from "./EditarSessaoModal";
import type { JornadaSession } from "@backend/lib/jornada/types";

let fetchMock: ReturnType<typeof vi.fn>;

const SESSION: JornadaSession = {
  id: "entry-1",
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
};

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EditarSessaoModal — correção de sessão HUMAN", () => {
  it("intervalo inválido (fim antes/igual ao início) bloqueia no client, sem chamar o backend", async () => {
    render(
      <EditarSessaoModal
        session={SESSION}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    const startValue = (screen.getByLabelText("Início") as HTMLInputElement)
      .value;
    // Fim == início ⇒ duração zero, deve ser rejeitado no client independente
    // do fuso horário do ambiente de teste.
    fireEvent.change(screen.getByLabelText("Fim"), {
      target: { value: startValue },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar correção" }));

    expect(
      screen.getByText("O fim precisa ser depois do início."),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("motivo 'Outro' sem texto bloqueia o salvamento", async () => {
    render(
      <EditarSessaoModal
        session={SESSION}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Motivo do ajuste *"), {
      target: { value: "Outro" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar correção" }));

    expect(screen.getByText("Informe o motivo do ajuste.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("salva a correção via PATCH /api/painel/jornada/entry/:id e chama onSaved (backend permanece autoridade)", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    });
    const onSaved = vi.fn();
    render(
      <EditarSessaoModal
        session={SESSION}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );

    fireEvent.change(screen.getByLabelText("Início"), {
      target: { value: "2026-05-20T13:30" },
    });
    fireEvent.change(screen.getByLabelText("Fim"), {
      target: { value: "2026-05-20T15:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar correção" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/jornada/entry/entry-1",
      expect.objectContaining({ method: "PATCH" }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.reason).toBe("Esqueci de fechar o cronômetro");
    expect(body).not.toHaveProperty("regularSeconds");
    expect(body).not.toHaveProperty("overtimeSeconds");
    expect(body).not.toHaveProperty("seconds");
  });

  it("erro do backend (ex.: sobreposição) exibe a mensagem retornada e não fecha o modal", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({
        error: "Sobreposição com outra sessão do mesmo executor.",
      }),
    });
    const onSaved = vi.fn();
    render(
      <EditarSessaoModal
        session={SESSION}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Salvar correção" }));

    await waitFor(() =>
      expect(
        screen.getByText("Sobreposição com outra sessão do mesmo executor."),
      ).toBeInTheDocument(),
    );
    expect(onSaved).not.toHaveBeenCalled();
  });
});
