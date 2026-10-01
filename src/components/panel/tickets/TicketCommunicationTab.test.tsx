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
import { TicketCommunicationTab } from "./TicketCommunicationTab";

const fetchMock = vi.fn();
const XSS = '<img src=x onerror="alert(1)">';

function json(body: unknown, ok = true, status = 200) {
  return Promise.resolve({ ok, status, json: async () => body });
}

function data(canSend: boolean, history: unknown[] = []) {
  return {
    recipient: "ma•••@example.test",
    hasDeliverableRecipient: true,
    canSend,
    templates: [
      {
        id: "parecer",
        label: "Parecer técnico",
        subject: "Parecer {{ticket.protocol}}",
        body: "Olá {{ticket.requesterName}}",
      },
    ],
    variables: [{ key: "ticket.protocol", label: "Protocolo" }],
    history,
  };
}

const HISTORY = [
  {
    id: "q1",
    channel: "E-mail",
    type: "Comunicação manual ao solicitante",
    templateLabel: XSS,
    recipient: "ma•••@example.test",
    author: "Ana",
    createdAt: "2026-09-10T12:00:00.000Z",
    scheduledFor: "2026-09-10T12:00:00.000Z",
    sentAt: "2026-09-10T12:01:00.000Z",
    status: "SENT",
    statusLabel: "Enviado",
  },
];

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
});

describe("TicketCommunicationTab", () => {
  it("colaborador vê o histórico (texto escapado), sem formulário de envio", async () => {
    fetchMock.mockImplementation(() => json(data(false, HISTORY)));
    const { container } = render(<TicketCommunicationTab ticketId="t1" />);
    expect(await screen.findByText(XSS)).toBeVisible();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/para ma•••@example\.test/)).toBeVisible();
    expect(screen.queryByText("Nova mensagem ao solicitante")).toBeNull();
  });

  it("admin: modelo → pré-visualizar → enviar; editar exige nova prévia", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return json(data(true));
      const body = JSON.parse(String(init.body));
      return body.action === "preview"
        ? json({
            preview: {
              subject: "Parecer MF-1",
              text: "Olá Maria",
              recipient: "ma•••@example.test",
            },
          })
        : json({ outcome: "QUEUED", scheduledFor: "2026-09-11T12:00:00.000Z" });
    });
    render(<TicketCommunicationTab ticketId="t1" />);
    fireEvent.change(await screen.findByLabelText("Modelo"), {
      target: { value: "parecer" },
    });
    expect(screen.getByLabelText("Assunto")).toHaveValue(
      "Parecer {{ticket.protocol}}",
    );

    const enviar = screen.getByRole("button", {
      name: /Enviar ao solicitante/,
    });
    expect(enviar).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Pré-visualizar/ }));
    expect(await screen.findByText("Olá Maria")).toBeVisible();
    expect(enviar).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Mensagem"), {
      target: { value: "Olá {{ticket.requesterName}}!" },
    });
    expect(enviar).toBeDisabled();
    expect(
      screen.getByText(/O texto mudou desde a pré-visualização/),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: /Pré-visualizar/ }));
    await waitFor(() => expect(enviar).toBeEnabled());
    fireEvent.click(enviar);
    expect(
      await screen.findByText(/agendada para o próximo expediente/),
    ).toBeVisible();

    const send = postBodies().find((b) => b.action === "send");
    expect(Object.keys(send).sort()).toEqual([
      "action",
      "body",
      "requestId",
      "subject",
      "templateId",
    ]);
    expect(send.body).toBe("Olá {{ticket.requesterName}}!");
  });

  it("erro do servidor aparece no formulário", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? json(
            { error: "Variável de template não permitida: {{x}}" },
            false,
            400,
          )
        : json(data(true)),
    );
    render(<TicketCommunicationTab ticketId="t1" />);
    fireEvent.change(await screen.findByLabelText("Modelo"), {
      target: { value: "parecer" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Pré-visualizar/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Variável de template não permitida",
    );
  });
});
