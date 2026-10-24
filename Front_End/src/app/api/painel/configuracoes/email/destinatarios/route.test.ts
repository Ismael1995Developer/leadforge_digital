/**
 * API destinatários de cópia — admin only.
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
vi.mock("@backend/lib/email/copy-recipients", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/copy-recipients")>();
  return {
    ...actual,
    listEmailCopyRecipientsForMatrix: vi.fn(),
    createEmailCopyRecipient: vi.fn(),
  };
});

import { ForbiddenError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  createEmailCopyRecipient,
  listEmailCopyRecipientsForMatrix,
} from "@backend/lib/email/copy-recipients";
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
  vi.mocked(listEmailCopyRecipientsForMatrix).mockResolvedValue({
    spaceWide: [],
    clientScoped: [],
  });
  vi.mocked(createEmailCopyRecipient).mockReset();
});

describe("GET/POST destinatarios", () => {
  it("exige admin", async () => {
    vi.mocked(requireTenantAdmin).mockRejectedValue(
      new ForbiddenError("Sem permissão."),
    );
    const res = await GET(
      new NextRequest(
        "http://localhost/api/painel/configuracoes/email/destinatarios",
      ),
    );
    expect(res.status).toBe(403);
  });

  it("lista matriz do Space ativo", async () => {
    const res = await GET(
      new NextRequest(
        "http://localhost/api/painel/configuracoes/email/destinatarios",
      ),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.clientScope).toBe("DEDICATED_CLIENT");
    expect(listEmailCopyRecipientsForMatrix).toHaveBeenCalledWith(
      "leadforge",
      "myfamily",
      null,
    );
  });

  it("cria destinatário", async () => {
    vi.mocked(createEmailCopyRecipient).mockResolvedValue({
      id: "r1",
      space: "myfamily",
      clientId: null,
      name: "Gisele",
      email: "g@x.test",
      active: true,
      eventKeys: [],
    });
    const res = await POST(
      new NextRequest("http://localhost/api", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Gisele", email: "g@x.test" }),
      }),
    );
    expect(res.status).toBe(201);
    expect(createEmailCopyRecipient).toHaveBeenCalled();
  });
});
