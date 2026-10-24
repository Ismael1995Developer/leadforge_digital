/**
 * ensureClientWelcomeEmail — unitário (mocks). Cobertura:
 * LEAD→ACTIVE envia 1×; ACTIVE→ACTIVE não; sem e-mail skip; gate comercial;
 * TO = Client.email; falha SMTP não lança; claim impede duplicata.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

const sendAutomaticEmail = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    kind: "SENT",
    result: { success: true, messageId: "m1" },
  }),
);
const renderWelcome = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    source: "SYSTEM",
    templateSource: "SYSTEM",
    mode: "CODE_RENDERER",
    subject: "Bem-vindo(a) à LeadForge Digital",
    html: "<html>welcome</html>",
  }),
);
const logCommercialEvent = vi.hoisted(() =>
  vi.fn().mockResolvedValue(undefined),
);

vi.mock("@backend/lib/email/automatic-delivery", () => ({
  sendAutomaticEmail,
}));
vi.mock("@backend/lib/email/templates/render-dispatch", () => ({
  renderClientWelcomeForDispatch: renderWelcome,
}));
vi.mock("@backend/lib/marca/repository", () => ({
  getSpaceLogo: vi.fn().mockResolvedValue(null),
}));
vi.mock("@backend/lib/marca/client-brand", () => ({
  getClientLogoForEmbedding: vi.fn().mockResolvedValue(null),
}));
vi.mock("@backend/lib/comercial/eventos", () => ({
  logCommercialEvent,
}));
vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn().mockResolvedValue(undefined),
}));

const clientFindFirst = vi.hoisted(() => vi.fn());
const commercialFindFirst = vi.hoisted(() => vi.fn());
const commercialCreate = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ id: "e1" }),
);

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    client: { findFirst: clientFindFirst },
    commercialFlowEvent: {
      findFirst: commercialFindFirst,
      create: commercialCreate,
    },
  },
}));

import { ensureClientWelcomeEmail } from "./welcome";

const BASE_CLIENT = {
  id: "client-a",
  status: "ACTIVE",
  email: "cliente@exemplo.invalid",
  companyName: "Empresa Exemplo",
  contactName: "Contato Exemplo",
};

describe("ensureClientWelcomeEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    commercialFindFirst.mockResolvedValue(null);
    clientFindFirst.mockResolvedValue({ ...BASE_CLIENT });
    sendAutomaticEmail.mockResolvedValue({
      kind: "SENT",
      result: { success: true, messageId: "m1" },
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("ACTIVE com e-mail: TO = Client.email + 1 sendAutomaticEmail", async () => {
    const result = await ensureClientWelcomeEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "client-a",
      dealId: "deal-1",
    });
    expect(result).toEqual({ status: "sent" });
    expect(sendAutomaticEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: "client.welcome",
        tenantId: "leadforge",
        space: "marketing",
        to: "cliente@exemplo.invalid",
        clientId: "client-a",
      }),
    );
    expect(sendAutomaticEmail).toHaveBeenCalledTimes(1);
    expect(commercialCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "client.welcome_sent",
          metadata: { clientId: "client-a" },
        }),
      }),
    );
  });

  it("já claimado (welcome_sent) → already_sent, zero SMTP", async () => {
    commercialFindFirst.mockResolvedValue({ id: "existing" });
    const result = await ensureClientWelcomeEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "client-a",
    });
    expect(result).toEqual({ status: "skipped", reason: "already_sent" });
    expect(sendAutomaticEmail).not.toHaveBeenCalled();
  });

  it("Client sem e-mail → skip sem claim welcome_sent", async () => {
    clientFindFirst.mockResolvedValue({
      ...BASE_CLIENT,
      email: null,
    });
    const result = await ensureClientWelcomeEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "client-a",
    });
    expect(result).toEqual({ status: "skipped", reason: "no_email" });
    expect(sendAutomaticEmail).not.toHaveBeenCalled();
    expect(logCommercialEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "client.welcome_skipped",
        metadata: { clientId: "client-a", reason: "no_email" },
      }),
    );
    expect(commercialCreate).not.toHaveBeenCalled();
  });

  it("Client não ACTIVE → skip", async () => {
    clientFindFirst.mockResolvedValue({
      ...BASE_CLIENT,
      status: "LEAD",
    });
    const result = await ensureClientWelcomeEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "client-a",
    });
    expect(result).toEqual({ status: "skipped", reason: "not_active" });
    expect(sendAutomaticEmail).not.toHaveBeenCalled();
  });

  it("falha SMTP → failed, não lança, ACTIVE preservado (caller)", async () => {
    sendAutomaticEmail.mockResolvedValue({
      kind: "FAILED",
      error: "smtp down",
    });
    const result = await ensureClientWelcomeEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "client-a",
    });
    expect(result).toEqual({ status: "failed" });
    expect(logCommercialEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "client.welcome_failed" }),
    );
  });

  it("usa e-mail atual do Client (não congela)", async () => {
    clientFindFirst.mockResolvedValue({
      ...BASE_CLIENT,
      email: "novo@exemplo.invalid",
    });
    await ensureClientWelcomeEmail({
      tenantId: "leadforge",
      space: "solar",
      clientId: "client-a",
    });
    expect(sendAutomaticEmail.mock.calls[0][0].to).toBe("novo@exemplo.invalid");
  });

  it("fora do horário → queued (operação ok)", async () => {
    sendAutomaticEmail.mockResolvedValue({
      kind: "QUEUED",
      queueId: "q1",
      scheduledFor: "2026-09-28T11:00:00.000Z",
    });
    const result = await ensureClientWelcomeEmail({
      tenantId: "leadforge",
      space: "marketing",
      clientId: "client-a",
    });
    expect(result).toEqual({ status: "queued" });
  });
});
