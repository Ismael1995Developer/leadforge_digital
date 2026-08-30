// @vitest-environment jsdom
/**
 * Confirmação de "Cancelar reunião", isolada de `MeetingRoomModal` (que já
 * cobre a integração completa — abrir a partir do botão do rodapé, parar o
 * timer local e sair da sala no sucesso). Aqui: o contrato do próprio
 * componente (props `meetingId`/`onBack`/`onCancelled`) e a chamada à API.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { CancelMeetingModal } from "./CancelMeetingModal";

let fetchMock: ReturnType<typeof vi.fn>;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CancelMeetingModal", () => {
  it("mostra a pergunta e o texto de preservação de tempo/nenhuma tarefa gerada", () => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <CancelMeetingModal
        meetingId="m1"
        onBack={vi.fn()}
        onCancelled={vi.fn()}
      />,
    );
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

  it("Voltar chama onBack sem chamar a API", () => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const onBack = vi.fn();
    render(
      <CancelMeetingModal
        meetingId="m1"
        onBack={onBack}
        onCancelled={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    expect(onBack).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("confirmar chama POST /api/painel/reunioes/{id}/cancelar e onCancelled no sucesso", async () => {
    fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    const onCancelled = vi.fn();
    render(
      <CancelMeetingModal
        meetingId="m7"
        onBack={vi.fn()}
        onCancelled={onCancelled}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancelar reunião" }));

    await waitFor(() => expect(onCancelled).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/reunioes/m7/cancelar",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("erro da API: mostra a mensagem inline e NÃO chama onCancelled", async () => {
    fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({
        error: "Reunião já encerrada não pode ser cancelada.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const onCancelled = vi.fn();
    render(
      <CancelMeetingModal
        meetingId="m1"
        onBack={vi.fn()}
        onCancelled={onCancelled}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancelar reunião" }));

    await waitFor(() =>
      expect(
        screen.getByText("Reunião já encerrada não pode ser cancelada."),
      ).toBeInTheDocument(),
    );
    expect(onCancelled).not.toHaveBeenCalled();
  });
});
