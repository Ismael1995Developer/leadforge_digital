/**
 * API destinatários principais — admin only (Etapa 12).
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
vi.mock("@backend/lib/email/functional-recipients", () => ({
  listClientFunctionalRecipientsForClient: vi.fn(),
  upsertClientFunctionalRecipient: vi.fn(),
  clearClientFunctionalRecipient: vi.fn(),
}));

import { ForbiddenError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  clearClientFunctionalRecipient,
  listClientFunctionalRecipientsForClient,
  upsertClientFunctionalRecipient,
} from "@backend/lib/email/functional-recipients";
import { DELETE, GET, PUT } from "./route";

const admin = {
  user: { id: "u1", email: "dono@x.test", role: "admin" },
  tenantId: "leadforge",
  master: false,
  owner: true,
  crossTenant: false,
};

describe("API destinatarios-principais", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTenantAdmin).mockResolvedValue(admin as never);
    vi.mocked(getActiveSpaceId).mockResolvedValue("marketing");
    vi.mocked(listClientFunctionalRecipientsForClient).mockResolvedValue({
      clientId: "c1",
      companyName: "Acme",
      clientDefaultEmail: "a@x.com",
      purposes: [],
    });
  });

  it("GET sem clientId devolve registry", async () => {
    const res = await GET(
      new NextRequest(
        "http://localhost/api/painel/configuracoes/email/destinatarios-principais",
      ),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(
      json.registry.some((r: { purpose: string }) => r.purpose === "FINANCE"),
    ).toBe(true);
    expect(json.client).toBeNull();
  });

  it("PUT chama upsert com tenant da sessão", async () => {
    vi.mocked(upsertClientFunctionalRecipient).mockResolvedValue({
      purpose: "FINANCE",
      label: "Financeiro",
      status: "AVAILABLE",
      primaryOverrideAllowed: true,
      blockedNote: null,
      configuredEmail: "fin@x.com",
      configuredName: null,
      active: true,
      clientDefaultEmail: "a@x.com",
      effectiveEmail: "fin@x.com",
      effectiveSource: "FUNCTIONAL",
    });
    const res = await PUT(
      new NextRequest(
        "http://localhost/api/painel/configuracoes/email/destinatarios-principais",
        {
          method: "PUT",
          body: JSON.stringify({
            clientId: "c1",
            purpose: "FINANCE",
            email: "fin@x.com",
          }),
        },
      ),
    );
    expect(res.status).toBe(200);
    expect(upsertClientFunctionalRecipient).toHaveBeenCalledWith(
      "leadforge",
      "marketing",
      expect.objectContaining({
        clientId: "c1",
        purpose: "FINANCE",
        actorId: "u1",
      }),
    );
  });

  it("DELETE restaura padrão", async () => {
    const res = await DELETE(
      new NextRequest(
        "http://localhost/api/painel/configuracoes/email/destinatarios-principais?clientId=c1&purpose=FINANCE",
        { method: "DELETE" },
      ),
    );
    expect(res.status).toBe(200);
    expect(clearClientFunctionalRecipient).toHaveBeenCalledWith(
      "leadforge",
      "marketing",
      expect.objectContaining({ clientId: "c1", purpose: "FINANCE" }),
    );
  });

  it("não-admin é rejeitado", async () => {
    vi.mocked(requireTenantAdmin).mockRejectedValue(new ForbiddenError());
    const res = await GET(
      new NextRequest(
        "http://localhost/api/painel/configuracoes/email/destinatarios-principais",
      ),
    );
    expect(res.status).toBe(403);
  });
});
