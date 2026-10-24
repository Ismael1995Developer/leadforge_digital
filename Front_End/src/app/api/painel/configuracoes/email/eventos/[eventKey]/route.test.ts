/**
 * API Configurações → E-mails → eventos (CC por Space).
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
vi.mock("@backend/lib/email/space-event-config", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@backend/lib/email/space-event-config")
    >();
  return {
    ...actual,
    getSpaceEmailEventConfig: vi.fn(),
    saveSpaceEmailEventConfig: vi.fn(),
    clearSpaceEmailEventConfig: vi.fn(),
  };
});

import { ForbiddenError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  clearSpaceEmailEventConfig,
  getSpaceEmailEventConfig,
  saveSpaceEmailEventConfig,
} from "@backend/lib/email/space-event-config";
import { GET, PUT } from "./route";

const admin = {
  user: { id: "u1", email: "dono@x.test", role: "admin" },
  tenantId: "leadforge",
  master: false,
  owner: true,
  crossTenant: false,
};

function req(body?: unknown) {
  return new NextRequest("http://localhost/api", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.mocked(requireTenantAdmin).mockReset();
  vi.mocked(requireTenantAdmin).mockResolvedValue(admin as never);
  vi.mocked(getActiveSpaceId).mockResolvedValue("myfamily");
  vi.mocked(getSpaceEmailEventConfig).mockReset();
  vi.mocked(saveSpaceEmailEventConfig).mockReset();
  vi.mocked(clearSpaceEmailEventConfig).mockReset();
});

describe("GET /configuracoes/email/eventos/[eventKey]", () => {
  it("exige admin", async () => {
    vi.mocked(requireTenantAdmin).mockRejectedValue(
      new ForbiddenError("Sem permissão."),
    );
    const res = await GET(req(), {
      params: Promise.resolve({ eventKey: "ticket.opened" }),
    });
    expect(res.status).toBe(403);
  });

  it("rejeita eventKey inválido", async () => {
    const res = await GET(req(), {
      params: Promise.resolve({ eventKey: "ticket.invented" }),
    });
    expect(res.status).toBe(400);
  });

  it("devolve config do Space ativo", async () => {
    vi.mocked(getSpaceEmailEventConfig).mockResolvedValue({
      eventKey: "ticket.opened",
      space: "myfamily",
      ccEmails: ["a@x.com"],
      configured: true,
    });
    const res = await GET(req(), {
      params: Promise.resolve({ eventKey: "ticket.opened" }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ccEmails).toEqual(["a@x.com"]);
    expect(json.space).toBe("myfamily");
    expect(getSpaceEmailEventConfig).toHaveBeenCalledWith(
      "leadforge",
      "myfamily",
      "ticket.opened",
    );
  });
});

describe("PUT /configuracoes/email/eventos/[eventKey]", () => {
  it("grava CC no tenant/space da sessão", async () => {
    vi.mocked(saveSpaceEmailEventConfig).mockResolvedValue({
      eventKey: "ticket.opened",
      space: "myfamily",
      ccEmails: ["gestor@x.com", "ti@y.com"],
      configured: true,
    });
    const res = await PUT(req({ ccEmails: ["gestor@x.com", "ti@y.com"] }), {
      params: Promise.resolve({ eventKey: "ticket.opened" }),
    });
    expect(res.status).toBe(200);
    expect(saveSpaceEmailEventConfig).toHaveBeenCalledWith(
      "leadforge",
      "myfamily",
      "ticket.opened",
      { ccEmails: ["gestor@x.com", "ti@y.com"] },
      "u1",
    );
  });

  it("recusa evento RESERVED sem gravar", async () => {
    const res = await PUT(req({ ccEmails: ["a@x.com"] }), {
      params: Promise.resolve({ eventKey: "ticket.sla_at_risk" }),
    });
    expect(res.status).toBe(400);
    expect(saveSpaceEmailEventConfig).not.toHaveBeenCalled();
  });

  it("restoreDefault limpa a linha", async () => {
    vi.mocked(clearSpaceEmailEventConfig).mockResolvedValue({
      eventKey: "ticket.opened",
      space: "myfamily",
      ccEmails: [],
      configured: false,
    });
    const res = await PUT(req({ restoreDefault: true }), {
      params: Promise.resolve({ eventKey: "ticket.opened" }),
    });
    expect(res.status).toBe(200);
    expect(clearSpaceEmailEventConfig).toHaveBeenCalled();
  });

  it("recusa CC em approval_requested (token no HTML)", async () => {
    const res = await PUT(req({ ccEmails: ["gestor@x.com"] }), {
      params: Promise.resolve({ eventKey: "ticket.approval_requested" }),
    });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/token|aprovação/i);
    expect(saveSpaceEmailEventConfig).not.toHaveBeenCalled();
  });

  it("recusa CC em approval_escalated", async () => {
    const res = await PUT(req({ ccEmails: ["gestor@x.com"] }), {
      params: Promise.resolve({ eventKey: "ticket.approval_escalated" }),
    });
    expect(res.status).toBe(400);
    expect(saveSpaceEmailEventConfig).not.toHaveBeenCalled();
  });
});
