import { describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/tickets/opening-email", () => ({
  brandedConfig: vi.fn(async (_space: string, form: unknown) => form),
}));

import { sendEmail } from "@backend/lib/email/sender";
import {
  buildTicketOpenedPreview,
  previewTicketOpenedFixture,
} from "./preview-ticket-opened";

vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(),
}));

describe("preview ticket.opened", () => {
  it("fixture não usa e-mails reais nem id de OS real", () => {
    const t = previewTicketOpenedFixture("myfamily");
    expect(t.id).toBe("preview-ticket-opened");
    expect(t.requesterEmail).toContain("preview.invalid");
    expect(t.requesterName).toBe("Cliente Exemplo");
    expect(t.subject).toMatch(/exemplo/i);
  });

  it("usa o renderer de produção e nunca chama sendEmail", async () => {
    const preview = await buildTicketOpenedPreview("myfamily");
    expect(preview.eventKey).toBe("ticket.opened");
    expect(preview.subject).toMatch(/Novo chamado/i);
    expect(preview.html).toContain("Novo chamado para triar");
    expect(preview.html).toContain("Cliente Exemplo");
    expect(preview.html).not.toContain("<script>");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("espaço sem chamados falha com mensagem clara", async () => {
    await expect(buildTicketOpenedPreview("particular")).rejects.toThrow(
      /não usa o módulo de Chamados/i,
    );
  });
});
