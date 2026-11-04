// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const conversations = vi.fn();
const messages = vi.fn();
const send = vi.fn();

vi.mock("@backend/lib/telegram/account/client", () => {
  class TelegramApiError extends Error {
    retryAfterSeconds?: number;
    constructor(
      message: string,
      public code?: string,
      public status?: number,
    ) {
      super(message);
      this.name = "TelegramApiError";
    }
  }
  return {
    TelegramApiError,
    fetchTelegramConversations: (...args: unknown[]) => conversations(...args),
    fetchTelegramMessages: (...args: unknown[]) => messages(...args),
    sendTelegramMessage: (...args: unknown[]) => send(...args),
    telegramLiveUrl: () => "/api/painel/canais/telegram/marketing/live",
  };
});

import { TelegramApiError } from "@backend/lib/telegram/account/client";
import { TelegramInbox } from "./TelegramInbox";

const conversation = {
  peerId: "99",
  name: "Ana",
  handle: null,
  preview: "frase simulada",
  lastMessageAt: "2026-11-04T12:00:00.000Z",
  unreadCount: 1,
};

beforeEach(() => {
  conversations.mockReset();
  messages.mockReset();
  send.mockReset();
  conversations.mockResolvedValue({ conversations: [conversation] });
  messages.mockResolvedValue({
    messages: [
      {
        id: "m1",
        externalId: "7",
        direction: "INBOUND",
        text: "frase simulada",
        sentAt: "2026-11-04T12:00:00.000Z",
        senderName: "Ana",
        deliveryStatus: "RECEIVED",
      },
    ],
  });
  vi.stubGlobal(
    "EventSource",
    class {
      addEventListener() {}
      close() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TelegramInbox simulada", () => {
  it("mostra carregamento, a conversa e o histórico", async () => {
    let release: (value: { conversations: unknown[] }) => void = () => {};
    conversations.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    render(<TelegramInbox account="marketing" connected />);
    expect(screen.getByText("Carregando…")).toBeInTheDocument();
    release({ conversations: [conversation] });
    fireEvent.click(await screen.findByRole("button", { name: /Ana/ }));
    expect(await screen.findByText("frase simulada")).toBeInTheDocument();
  });

  it("mostra desconexão, falha de envio e FLOOD_WAIT", async () => {
    const { rerender } = render(
      <TelegramInbox account="marketing" connected={false} />,
    );
    expect(await screen.findByText(/Conta desconectada/)).toBeInTheDocument();
    rerender(<TelegramInbox account="marketing" connected />);
    fireEvent.click(await screen.findByRole("button", { name: /Ana/ }));
    await screen.findByText("frase simulada");
    const field = screen.getByPlaceholderText("Escreva uma mensagem");
    fireEvent.change(field, { target: { value: "resposta" } });
    send.mockRejectedValueOnce(new Error("Falha ao enviar a mensagem."));
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect(
      await screen.findByText("Falha ao enviar a mensagem."),
    ).toBeInTheDocument();
    const flood = new TelegramApiError("aguarde", "FLOOD_WAIT", 429);
    flood.retryAfterSeconds = 12;
    send.mockRejectedValueOnce(flood);
    fireEvent.change(field, { target: { value: "de novo" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    expect(
      await screen.findByText(
        "O Telegram pediu para esperar 12 s antes de enviar.",
      ),
    ).toBeInTheDocument();
  });
});
