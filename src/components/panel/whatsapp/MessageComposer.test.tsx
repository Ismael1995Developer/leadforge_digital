// @vitest-environment jsdom
/**
 * Regressão da mensagem que "duplicava" ao enviar: o compositor gerava um id
 * para a bolha provisória e OUTRO para trocá-la pela real — a provisória
 * ficava na tela ao lado da real e, na falha, nunca ficava vermelha (o texto
 * voltava à caixa e o atendente mandava de novo). Agora bolha, envio,
 * confirmação e falha usam o mesmo id, e o envio leva esse id ao gateway.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const send = vi.fn();
vi.mock("./WhatsAppProvider", () => ({ useWhatsApp: () => ({ send }) }));
vi.mock("@/lib/whatsapp/client", () => ({
  sendMedia: vi.fn(),
  sendPresence: vi.fn(async () => undefined),
  sendVoice: vi.fn(),
}));
vi.mock("./QuickReplyPicker", () => ({ QuickReplyPicker: () => null }));
vi.mock("./EmojiPicker", () => ({ EmojiPicker: () => null }));
vi.mock("./VoiceRecorder", () => ({ VoiceRecorder: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { MessageComposer } from "./MessageComposer";
import type { WaMessage } from "@/lib/whatsapp/types";

const JID = "5511988887777@s.whatsapp.net";

afterEach(() => {
  cleanup();
  send.mockReset();
});

function renderComposer() {
  const onOptimisticMessage = vi.fn();
  const onMessageResolved = vi.fn();
  const onMessageFailed = vi.fn();
  render(
    <MessageComposer
      account="marketing"
      jid={JID}
      onOptimisticMessage={onOptimisticMessage}
      onMessageResolved={onMessageResolved}
      onMessageFailed={onMessageFailed}
    />,
  );
  const box = screen.getByRole("textbox");
  return { box, onOptimisticMessage, onMessageResolved, onMessageFailed };
}

describe("MessageComposer — envio de texto", () => {
  it("bolha, envio e confirmação usam o mesmo id; Enter repetido não manda duas vezes", async () => {
    let resolve: (m: WaMessage) => void = () => undefined;
    send.mockImplementation(() => new Promise<WaMessage>((r) => (resolve = r)));
    const { box, onOptimisticMessage, onMessageResolved } = renderComposer();

    fireEvent.change(box, { target: { value: "oi" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.keyDown(box, { key: "Enter" });

    expect(send).toHaveBeenCalledTimes(1);
    const bubble = onOptimisticMessage.mock.calls[0][0] as WaMessage;
    expect(send).toHaveBeenCalledWith(
      "marketing",
      JID,
      "oi",
      undefined,
      bubble.id,
    );

    const real = { ...bubble, id: "REAL-1", pending: false };
    resolve(real);
    await vi.waitFor(() =>
      expect(onMessageResolved).toHaveBeenCalledWith(bubble.id, real),
    );
  });

  it("na falha, a própria bolha fica marcada e o texto não volta à caixa", async () => {
    send.mockRejectedValue(new Error("fora do ar"));
    const { box, onOptimisticMessage, onMessageFailed } = renderComposer();

    fireEvent.change(box, { target: { value: "oi" } });
    fireEvent.keyDown(box, { key: "Enter" });

    const bubble = onOptimisticMessage.mock.calls[0][0] as WaMessage;
    await vi.waitFor(() =>
      expect(onMessageFailed).toHaveBeenCalledWith(bubble.id),
    );
    expect(box).toHaveValue("");
  });
});
