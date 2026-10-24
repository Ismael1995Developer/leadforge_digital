import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
}));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/integracoes/bolten-link", () => ({
  getBoltenStatus: vi.fn(),
  listBoltenProjectsForClient: vi.fn(),
  linkBoltenProject: vi.fn(),
  unlinkBoltenProject: vi.fn(),
}));

import { ForbiddenError } from "@backend/lib/api";
import { requireAdmin, requireAuth } from "@backend/lib/auth-guard";
import * as link from "@backend/lib/integracoes/bolten-link";
import { GET as statusGET } from "./route";
import { GET as projectsGET } from "./projects/route";
import { DELETE as linkDELETE, POST as linkPOST } from "./link/route";

const params = { params: Promise.resolve({ id: "client-1" }) };
const scope = {
  tenantId: "leadforge",
  space: "marketing",
  clientId: "client-1",
};
const url = "http://localhost/api/painel/clientes/client-1/bolten";

function post(body: unknown) {
  return new NextRequest(`${url}/link`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireAuth).mockResolvedValue({
    id: "u1",
    role: "colaborador",
  } as never);
  vi.mocked(requireAdmin).mockResolvedValue({
    id: "admin-1",
    role: "admin",
  } as never);
  vi.mocked(link.getBoltenStatus).mockResolvedValue({
    configured: true,
    link: null,
  });
});

describe("rotas Bolten — exigem admin para listar, vincular e desvincular", () => {
  it.each([
    [
      "GET projects",
      () => projectsGET(new NextRequest(`${url}/projects`), params),
    ],
    ["POST link", () => linkPOST(post({ projectId: "x" }), params)],
    ["DELETE link", () => linkDELETE(new NextRequest(`${url}/link`), params)],
  ])("%s sem admin: 403 e nada é chamado", async (_name, call) => {
    vi.mocked(requireAdmin).mockRejectedValue(new ForbiddenError());
    const res = await call();
    expect(res.status).toBe(403);
    expect(link.listBoltenProjectsForClient).not.toHaveBeenCalled();
    expect(link.linkBoltenProject).not.toHaveBeenCalled();
    expect(link.unlinkBoltenProject).not.toHaveBeenCalled();
  });

  it("tenant e espaço vêm da sessão; do request só o id do cliente", async () => {
    await linkPOST(post({ projectId: "abc" }), params);
    expect(link.linkBoltenProject).toHaveBeenCalledWith(
      scope,
      "abc",
      "admin-1",
    );
  });

  it("corpo sem projectId (ou com campo extra) é 400 e não vincula", async () => {
    for (const body of [
      {},
      { projectId: "" },
      { projectId: "a", clientId: "outro" },
    ]) {
      const res = await linkPOST(post(body), params);
      expect(res.status).toBe(400);
    }
    expect(link.linkBoltenProject).not.toHaveBeenCalled();
  });

  it("desvincular chama só o soft delete local", async () => {
    const res = await linkDELETE(new NextRequest(`${url}/link`), params);
    expect(res.status).toBe(200);
    expect(link.unlinkBoltenProject).toHaveBeenCalledWith(scope, "admin-1");
  });
});

describe("GET status", () => {
  it("colaborador vê o estado, sem poder gerenciar", async () => {
    const res = await statusGET(new NextRequest(url), params);
    expect(await res.json()).toEqual({
      bolten: { configured: true, link: null, canManage: false },
    });
  });

  it("admin por sessão gerencia; chave de API de agente não", async () => {
    vi.mocked(requireAuth).mockResolvedValue({
      id: "a",
      role: "admin",
    } as never);
    expect(
      (await (await statusGET(new NextRequest(url), params)).json()).bolten
        .canManage,
    ).toBe(true);

    vi.mocked(requireAuth).mockResolvedValue({
      id: "a",
      role: "admin",
      via: "api-key",
    } as never);
    expect(
      (await (await statusGET(new NextRequest(url), params)).json()).bolten
        .canManage,
    ).toBe(false);
  });
});
