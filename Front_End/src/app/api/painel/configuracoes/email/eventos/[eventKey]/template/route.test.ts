/**
 * API template override — mocks de auth/espaço. Sem SMTP.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/tenant/ownership", () => ({
  requireTenantAdmin: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn(),
}));
vi.mock("@backend/lib/email/templates/space-template-override", () => ({
  isTemplateOverrideSupported: vi.fn((k: string) => k === "ticket.opened"),
  getSpaceEmailTemplateOverride: vi.fn(),
  saveSpaceEmailTemplateOverride: vi.fn(),
  clearSpaceEmailTemplateOverride: vi.fn(),
}));
vi.mock("@backend/lib/email/space-event-config", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@backend/lib/email/space-event-config")
    >();
  return {
    ...actual,
    requireEmailEventKey: actual.requireEmailEventKey,
  };
});

import { ForbiddenError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  clearSpaceEmailTemplateOverride,
  getSpaceEmailTemplateOverride,
  saveSpaceEmailTemplateOverride,
} from "@backend/lib/email/templates/space-template-override";
import { GET, PUT, DELETE } from "./route";

const admin = {
  tenantId: "leadforge",
  user: { id: "admin-1" },
};

beforeEach(() => {
  vi.mocked(requireTenantAdmin).mockReset();
  vi.mocked(getActiveSpaceId).mockReset();
  vi.mocked(getSpaceEmailTemplateOverride).mockReset();
  vi.mocked(saveSpaceEmailTemplateOverride).mockReset();
  vi.mocked(clearSpaceEmailTemplateOverride).mockReset();
  vi.mocked(requireTenantAdmin).mockResolvedValue(admin as never);
  vi.mocked(getActiveSpaceId).mockResolvedValue("myfamily");
});

function params(eventKey: string) {
  return { params: Promise.resolve({ eventKey }) };
}

describe("GET/PUT/DELETE template", () => {
  it("GET devolve SYSTEM quando sem override", async () => {
    vi.mocked(getSpaceEmailTemplateOverride).mockResolvedValue({
      eventKey: "ticket.opened",
      space: "myfamily",
      subjectTemplate: null,
      bodyTemplate: null,
      active: false,
      configured: false,
      source: "SYSTEM",
      sourceLabel: "Padrão do sistema",
      allowedVariables: ["ticket.number"],
      variableDefs: [],
    });
    const res = await GET({} as never, params("ticket.opened"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.source).toBe("SYSTEM");
    expect(getSpaceEmailTemplateOverride).toHaveBeenCalledWith(
      "leadforge",
      "myfamily",
      "ticket.opened",
    );
  });

  it("PUT salva com tenant/space da sessão", async () => {
    vi.mocked(saveSpaceEmailTemplateOverride).mockResolvedValue({
      eventKey: "ticket.opened",
      space: "myfamily",
      subjectTemplate: "OS {{ticket.number}}",
      bodyTemplate: "<p>x</p>",
      active: true,
      configured: true,
      source: "SPACE_OVERRIDE",
      sourceLabel: "Personalizado para este Space",
      allowedVariables: [],
      variableDefs: [],
      sanitizationStripped: false,
    });
    const req = {
      json: async () => ({
        subjectTemplate: "OS {{ticket.number}}",
        bodyTemplate: "<p>x</p>",
        tenantId: "evil-tenant",
        space: "evil-space",
      }),
    };
    const res = await PUT(req as never, params("ticket.opened"));
    expect(res.status).toBe(200);
    expect(saveSpaceEmailTemplateOverride).toHaveBeenCalledWith(
      "leadforge",
      "myfamily",
      "ticket.opened",
      {
        subjectTemplate: "OS {{ticket.number}}",
        bodyTemplate: "<p>x</p>",
      },
      "admin-1",
    );
  });

  it("PUT restoreDefault limpa override", async () => {
    vi.mocked(clearSpaceEmailTemplateOverride).mockResolvedValue({
      eventKey: "ticket.opened",
      space: "myfamily",
      subjectTemplate: null,
      bodyTemplate: null,
      active: false,
      configured: false,
      source: "SYSTEM",
      sourceLabel: "Padrão do sistema",
      allowedVariables: [],
      variableDefs: [],
    });
    const req = { json: async () => ({ restoreDefault: true }) };
    const res = await PUT(req as never, params("ticket.opened"));
    expect(res.status).toBe(200);
    expect(clearSpaceEmailTemplateOverride).toHaveBeenCalled();
  });

  it("DELETE restaura padrão", async () => {
    vi.mocked(clearSpaceEmailTemplateOverride).mockResolvedValue({
      eventKey: "ticket.opened",
      space: "myfamily",
      subjectTemplate: null,
      bodyTemplate: null,
      active: false,
      configured: false,
      source: "SYSTEM",
      sourceLabel: "Padrão do sistema",
      allowedVariables: [],
      variableDefs: [],
    });
    const res = await DELETE({} as never, params("ticket.opened"));
    expect(res.status).toBe(200);
  });

  it("eventKey inválido → 400", async () => {
    const res = await GET({} as never, params("nao.existe"));
    expect(res.status).toBe(400);
  });

  it("não-admin → erro do guard", async () => {
    vi.mocked(requireTenantAdmin).mockRejectedValue(
      new ForbiddenError("Sem permissão."),
    );
    const res = await GET({} as never, params("ticket.opened"));
    expect(res.status).toBe(403);
  });
});
