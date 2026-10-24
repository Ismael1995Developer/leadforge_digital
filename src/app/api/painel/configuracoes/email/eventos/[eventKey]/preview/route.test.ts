/**
 * Preview API — sem SMTP. Etapa 8: resolveEmailTemplate + renderer SYSTEM.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/ownership", () => ({
  requireTenantAdmin: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn(),
}));
vi.mock("@backend/lib/email/templates/render-preview", () => ({
  buildEventEmailPreview: vi.fn(),
}));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(),
}));

import { ForbiddenError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { buildEventEmailPreview } from "@backend/lib/email/templates/render-preview";
import { sendEmail } from "@backend/lib/email/sender";
import { GET, POST } from "./route";

const admin = {
  user: { id: "u1", email: "dono@x.test", role: "admin" },
  tenantId: "leadforge",
  master: false,
  owner: true,
  crossTenant: false,
};

beforeEach(() => {
  vi.mocked(requireTenantAdmin).mockReset();
  vi.mocked(requireTenantAdmin).mockResolvedValue(admin as never);
  vi.mocked(getActiveSpaceId).mockResolvedValue("myfamily");
  vi.mocked(buildEventEmailPreview).mockResolvedValue({
    eventKey: "ticket.opened",
    space: "myfamily",
    subject: "Assunto preview",
    html: "<html><body>ok</body></html>",
    ccEmails: ["gestor@x.com"],
    configured: true,
    toDescription: "Equipe",
    replyToDescription: "Solicitante",
    senderProfile: "SUPPORT",
    senderProfileLabel: "Suporte",
    templateSource: "SYSTEM",
    templateSourceLabel: "Padrão do sistema",
    allowedVariables: ["ticket.number"],
    variableDefs: [],
    sanitizationStripped: false,
    note: "Preview com dados fictícios — nenhum e-mail foi enviado.",
  });
  vi.mocked(sendEmail).mockReset();
});

describe("GET .../preview", () => {
  it("exige admin", async () => {
    vi.mocked(requireTenantAdmin).mockRejectedValue(
      new ForbiddenError("Sem permissão."),
    );
    const res = await GET(new NextRequest("http://localhost/preview"), {
      params: Promise.resolve({ eventKey: "ticket.opened" }),
    });
    expect(res.status).toBe(403);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("renderiza ticket.opened sem sendEmail e com fonte SYSTEM", async () => {
    const res = await GET(new NextRequest("http://localhost/preview"), {
      params: Promise.resolve({ eventKey: "ticket.opened" }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.subject).toBe("Assunto preview");
    expect(json.html).toContain("ok");
    expect(json.ccEmails).toEqual(["gestor@x.com"]);
    expect(json.senderProfileLabel).toBe("Suporte");
    expect(json.templateSource).toBe("SYSTEM");
    expect(json.templateSourceLabel).toBe("Padrão do sistema");
    expect(json.note).toMatch(/nenhum e-mail foi enviado/i);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(buildEventEmailPreview).toHaveBeenCalledWith({
      eventKey: "ticket.opened",
      tenantId: "leadforge",
      space: "myfamily",
    });
  });

  it("recusa preview de evento sem suporte", async () => {
    const { BadRequestError } = await import("@backend/lib/api");
    vi.mocked(buildEventEmailPreview).mockRejectedValue(
      new BadRequestError(
        "Preview disponível apenas para eventos com suporte nesta etapa.",
      ),
    );
    const res = await GET(new NextRequest("http://localhost/preview"), {
      params: Promise.resolve({ eventKey: "ticket.queue_entered" }),
    });
    expect(res.status).toBe(400);
  });

  it("POST preview de rascunho não chama sendEmail", async () => {
    const res = await POST(
      {
        json: async () => ({
          subjectTemplate: "OS {{ticket.number}}",
          bodyTemplate: "<p>{{ticket.subject}}</p>",
        }),
      } as never,
      { params: Promise.resolve({ eventKey: "ticket.opened" }) },
    );
    expect(res.status).toBe(200);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(buildEventEmailPreview).toHaveBeenCalledWith({
      eventKey: "ticket.opened",
      tenantId: "leadforge",
      space: "myfamily",
      draft: {
        subjectTemplate: "OS {{ticket.number}}",
        bodyTemplate: "<p>{{ticket.subject}}</p>",
      },
    });
  });
});
