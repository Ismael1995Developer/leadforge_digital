import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// As regras (tenant, só IA, teto, hash) têm suíte com Postgres real em
// `usuarios/api-keys.integration.test.ts`; aqui só a FIAÇÃO das rotas.
vi.mock("@backend/lib/usuarios/tenant-scope", () => ({
  requireOwnerScope: vi.fn(),
}));
vi.mock("@backend/lib/usuarios/api-keys", () => ({
  createAgentApiKey: vi.fn(),
  listAgentApiKeys: vi.fn(),
  revokeAgentApiKey: vi.fn(),
}));

import { ForbiddenError } from "@backend/lib/api";
import { requireOwnerScope } from "@backend/lib/usuarios/tenant-scope";
import {
  createAgentApiKey,
  listAgentApiKeys,
  revokeAgentApiKey,
} from "@backend/lib/usuarios/api-keys";
import { GET, POST } from "./route";
import { DELETE } from "./[keyId]/route";

const scopeMock = requireOwnerScope as unknown as ReturnType<typeof vi.fn>;
const createMock = createAgentApiKey as unknown as ReturnType<typeof vi.fn>;
const listMock = listAgentApiKeys as unknown as ReturnType<typeof vi.fn>;
const revokeMock = revokeAgentApiKey as unknown as ReturnType<typeof vi.fn>;

const SCOPE = { tenantId: "tenant-a", actorId: "dono-1", master: false };
const params = { params: Promise.resolve({ id: "agente-1" }) };
const url = "http://localhost/api/painel/usuarios/agente-1/chaves-api";

const post = (body: unknown) =>
  new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("chaves de API do agente — rotas", () => {
  it("sem escopo de dono: 403 e nenhuma chave gerada", async () => {
    scopeMock.mockRejectedValue(new ForbiddenError());

    const res = await POST(post({ name: "x", expiresInDays: 30 }), params);

    expect(res.status).toBe(403);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("validade fora das opções é 400 — nunca chega a gerar", async () => {
    scopeMock.mockResolvedValue(SCOPE);

    const res = await POST(post({ name: "x", expiresInDays: 7 }), params);

    expect(res.status).toBe(400);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("gera: 201, segredo na resposta e Cache-Control no-store", async () => {
    scopeMock.mockResolvedValue(SCOPE);
    createMock.mockResolvedValue({
      key: "lfk_00000000_segredo",
      apiKey: { id: "k1", prefix: "lfk_00000000", status: "ACTIVE" },
    });

    const res = await POST(post({ name: "Claude" }), params);

    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).key).toBe("lfk_00000000_segredo");
    // Validade padrão de 90 dias quando o corpo não informa.
    expect(createMock).toHaveBeenCalledWith("agente-1", SCOPE, {
      name: "Claude",
      expiresInDays: 90,
    });
  });

  it("lista com o escopo provado", async () => {
    scopeMock.mockResolvedValue(SCOPE);
    listMock.mockResolvedValue([]);

    const res = await GET(new NextRequest(url), params);

    expect(res.status).toBe(200);
    expect(listMock).toHaveBeenCalledWith("agente-1", SCOPE);
  });

  it("revoga a chave do agente informado", async () => {
    scopeMock.mockResolvedValue(SCOPE);
    revokeMock.mockResolvedValue({ id: "k1", status: "REVOKED" });

    const res = await DELETE(
      new NextRequest(`${url}/k1`, { method: "DELETE" }),
      {
        params: Promise.resolve({ id: "agente-1", keyId: "k1" }),
      },
    );

    expect(res.status).toBe(200);
    expect(revokeMock).toHaveBeenCalledWith("agente-1", "k1", SCOPE);
  });
});
