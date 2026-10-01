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
import { StatementSendPanel } from "./StatementSendPanel";

const fetchMock = vi.fn();

function json(body: unknown, ok = true, status = 200) {
  return Promise.resolve({ ok, status, json: async () => body });
}

const XSS = '<img src=x onerror="alert(1)">';
const SENT = {
  id: "q1",
  mode: "RESUMIDO",
  recipient: "fi•••@cliente.test",
  author: XSS,
  createdAt: "2026-10-01T12:00:00.000Z",
  scheduledFor: "2026-10-01T12:00:00.000Z",
  sentAt: "2026-10-01T12:01:00.000Z",
  status: "SENT",
  statusLabel: "Enviado",
};

const postBodies = () =>
  fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("StatementSendPanel", () => {
  it("agenda fora do expediente e só troca o requestId depois do envio", async () => {
    let resolvePost: (v: unknown) => void = () => {};
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method !== "POST")
        return json({ recipient: "fi•••@cliente.test", history: [] });
      return new Promise((r) => {
        resolvePost = r;
      });
    });
    render(
      <StatementSendPanel runId="r1" mode="DETALHADO" blockedReason={null} />,
    );
    const button = await screen.findByRole("button", {
      name: /Enviar ao cliente/,
    });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    // Duplo clique: o botão fica desabilitado enquanto o pedido está em curso.
    expect(screen.getByRole("button", { name: /Enviando/ })).toBeDisabled();
    resolvePost(
      await json({
        outcome: "QUEUED",
        scheduledFor: "2031-01-06T12:00:00.000Z",
        recipient: "fi•••@cliente.test",
      }),
    );
    expect(
      await screen.findByText(
        "Relatório agendado para envio no próximo horário comercial.",
      ),
    ).toBeVisible();

    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? json({ outcome: "SENT", scheduledFor: null, recipient: "x" })
        : json({ recipient: "fi•••@cliente.test", history: [] }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Enviar ao cliente/ }));
    await screen.findByText("Relatório enviado para x.");
    const [first, second] = postBodies();
    expect(Object.keys(first).sort()).toEqual(["mode", "requestId"]);
    expect(first.mode).toBe("DETALHADO");
    expect(second.requestId).not.toBe(first.requestId);
  });

  it("bloqueado pelo servidor ou sem e-mail: botão desabilitado com o motivo", async () => {
    fetchMock.mockImplementation(() => json({ recipient: null, history: [] }));
    render(
      <StatementSendPanel runId="r1" mode="RESUMIDO" blockedReason={null} />,
    );
    expect(
      await screen.findByText(
        "O cliente não tem um e-mail financeiro válido cadastrado.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Enviar ao cliente/ }),
    ).toBeDisabled();
    cleanup();

    render(
      <StatementSendPanel
        runId="r1"
        mode="RESUMIDO"
        blockedReason="Só um fechamento finalizado pode ser enviado ao cliente."
      />,
    );
    expect(
      await screen.findByText(
        "Só um fechamento finalizado pode ser enviado ao cliente.",
      ),
    ).toBeVisible();
  });

  it("reenvio pede confirmação; histórico escapado; erro do servidor em âmbar", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? json({ error: "O relatório tem inconsistência." }, false, 409)
        : json({ recipient: "fi•••@cliente.test", history: [SENT] }),
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { container } = render(
      <StatementSendPanel runId="r1" mode="RESUMIDO" blockedReason={null} />,
    );
    expect(await screen.findByText(XSS)).toBeVisible();
    expect(container.querySelector("img")).toBeNull();
    const button = screen.getByRole("button", { name: /Enviar ao cliente/ });
    await waitFor(() => expect(button).toBeEnabled());

    fireEvent.click(button);
    expect(confirm).toHaveBeenCalled();
    expect(postBodies()).toHaveLength(0);

    confirm.mockReturnValue(true);
    fireEvent.click(button);
    const status = await screen.findByText("O relatório tem inconsistência.");
    expect(status).toHaveClass("text-amber-200");
  });
});
