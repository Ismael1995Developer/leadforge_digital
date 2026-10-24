import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/auth-guard", () => ({
  requireAuth: vi.fn(),
}));
vi.mock("@backend/lib/usuarios/repository", () => ({
  getSchedule: vi.fn(),
  upsertSchedule: vi.fn(),
}));
vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn(),
}));
// A prova de tenant do alvo é testada com Postgres real em
// `usuarios/seguranca.integration.test.ts`; aqui só se verifica a FIAÇÃO da rota.
vi.mock("@backend/lib/usuarios/tenant-scope", () => ({
  requireAdminScope: vi.fn(),
  loadTenantMember: vi.fn(),
  assertCanManage: vi.fn(),
}));

import { requireAuth } from "@backend/lib/auth-guard";
import { getSchedule, upsertSchedule } from "@backend/lib/usuarios/repository";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { ForbiddenError, NotFoundError } from "@backend/lib/api";
import {
  assertCanManage,
  loadTenantMember,
  requireAdminScope,
} from "@backend/lib/usuarios/tenant-scope";
import { GET, PUT } from "./route";

const requireAuthMock = requireAuth as unknown as ReturnType<typeof vi.fn>;
const getScheduleMock = getSchedule as unknown as ReturnType<typeof vi.fn>;
const upsertScheduleMock = upsertSchedule as unknown as ReturnType<
  typeof vi.fn
>;
const getActiveSpaceIdMock = getActiveSpaceId as unknown as ReturnType<
  typeof vi.fn
>;

const requireAdminScopeMock = requireAdminScope as unknown as ReturnType<
  typeof vi.fn
>;
const loadTenantMemberMock = loadTenantMember as unknown as ReturnType<
  typeof vi.fn
>;
const assertCanManageMock = assertCanManage as unknown as ReturnType<
  typeof vi.fn
>;

const SCOPE = { tenantId: "tenant-a", actorId: "admin-1", master: false };
const params = { params: Promise.resolve({ id: "user-1" }) };

function putReq(body: unknown): NextRequest {
  return new NextRequest(
    "http://localhost/api/painel/usuarios/user-1/horario",
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    workDays: [1, 2, 3, 4, 5],
    workStart: "08:00",
    workEnd: "18:00",
    breaks: [],
    autoPause: true,
    autoCloseAtEnd: true,
    weeklyTargetMinutes: null,
    ...overrides,
  };
}

beforeEach(() => {
  requireAuthMock.mockReset();
  getScheduleMock.mockReset();
  upsertScheduleMock.mockReset();
  getActiveSpaceIdMock.mockReset();
  requireAdminScopeMock.mockReset();
  loadTenantMemberMock.mockReset();
  assertCanManageMock.mockReset();
  requireAdminScopeMock.mockResolvedValue(SCOPE);
  loadTenantMemberMock.mockResolvedValue({ user: {}, activeTenantIds: [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });
  getActiveSpaceIdMock.mockResolvedValue("marketing");
  getScheduleMock.mockResolvedValue({ userId: "user-1", space: "marketing" });
  upsertScheduleMock.mockResolvedValue({
    userId: "user-1",
    space: "marketing",
  });
});

describe("GET /api/painel/usuarios/[id]/horario", () => {
  it("busca o horário no espaço resolvido pelo contexto autenticado, não por parâmetro do client", async () => {
    await GET(new NextRequest("http://localhost/x"), params);

    expect(getActiveSpaceIdMock).toHaveBeenCalled();
    expect(getScheduleMock).toHaveBeenCalledWith("user-1", "marketing");
  });

  it("colaborador não pode ver horário de outro usuário", async () => {
    requireAuthMock.mockResolvedValue({
      id: "outro-user",
      role: "colaborador",
    });

    const res = await GET(new NextRequest("http://localhost/x"), params);

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(getScheduleMock).not.toHaveBeenCalled();
  });

  it("admin pode ver horário de usuário DO SEU TENANT — a prova do alvo é feita", async () => {
    requireAuthMock.mockResolvedValue({ id: "admin-1", role: "admin" });

    await GET(new NextRequest("http://localhost/x"), params);

    expect(requireAdminScopeMock).toHaveBeenCalled();
    expect(loadTenantMemberMock).toHaveBeenCalledWith(
      SCOPE,
      "user-1",
      undefined,
      "read",
    );
    expect(getScheduleMock).toHaveBeenCalledWith("user-1", "marketing");
  });

  it("admin NÃO lê o horário de quem é de OUTRO tenant: 404 e nada é lido", async () => {
    requireAuthMock.mockResolvedValue({ id: "admin-1", role: "admin" });
    loadTenantMemberMock.mockRejectedValue(
      new NotFoundError("Usuário não encontrado"),
    );

    const res = await GET(new NextRequest("http://localhost/x"), params);

    expect(res.status).toBe(404);
    expect(getScheduleMock).not.toHaveBeenCalled();
  });

  it("o PRÓPRIO horário não pede escopo de tenant", async () => {
    requireAuthMock.mockResolvedValue({ id: "user-1", role: "colaborador" });

    await GET(new NextRequest("http://localhost/x"), params);

    expect(requireAdminScopeMock).not.toHaveBeenCalled();
    expect(loadTenantMemberMock).not.toHaveBeenCalled();
    expect(getScheduleMock).toHaveBeenCalled();
  });
});

describe("PUT /api/painel/usuarios/[id]/horario", () => {
  it("6. ignora um Space forjado no corpo — o espaço usado é sempre o do contexto autenticado", async () => {
    getActiveSpaceIdMock.mockResolvedValue("marketing");

    await PUT(
      putReq({ ...validBody(), space: "solar" }), // tentativa cross-Space via body
      params,
    );

    expect(upsertScheduleMock).toHaveBeenCalledTimes(1);
    // 2º argumento é sempre o space resolvido no servidor — nunca "solar".
    expect(upsertScheduleMock).toHaveBeenCalledWith(
      "user-1",
      "marketing",
      expect.not.objectContaining({ space: "solar" }),
    );
  });

  it("troca de espaço ativo (cookie) muda o espaço usado no upsert, sem o client informar nada", async () => {
    getActiveSpaceIdMock.mockResolvedValue("solar");

    await PUT(putReq(validBody()), params);

    expect(upsertScheduleMock).toHaveBeenCalledWith(
      "user-1",
      "solar",
      expect.anything(),
    );
  });

  it("admin NÃO grava o horário de quem é de OUTRO tenant: 404 e nada é gravado", async () => {
    requireAuthMock.mockResolvedValue({ id: "admin-1", role: "admin" });
    loadTenantMemberMock.mockRejectedValue(
      new NotFoundError("Usuário não encontrado"),
    );

    const res = await PUT(putReq(validBody()), params);

    expect(res.status).toBe(404);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });

  it("admin NÃO grava o horário de conta compartilhada entre tenants ou de Master: 403 e nada é gravado", async () => {
    requireAuthMock.mockResolvedValue({ id: "admin-1", role: "admin" });
    assertCanManageMock.mockImplementation(() => {
      throw new ForbiddenError("Somente um Master pode alterá-lo.");
    });

    const res = await PUT(putReq(validBody()), params);

    expect(res.status).toBe(403);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });

  it("admin grava o horário de usuário do seu tenant", async () => {
    requireAuthMock.mockResolvedValue({ id: "admin-1", role: "admin" });

    const res = await PUT(putReq(validBody()), params);

    expect(res.status).toBe(200);
    expect(assertCanManageMock).toHaveBeenCalled();
    expect(upsertScheduleMock).toHaveBeenCalled();
  });

  it("colaborador não pode editar horário de outro usuário", async () => {
    requireAuthMock.mockResolvedValue({
      id: "outro-user",
      role: "colaborador",
    });

    const res = await PUT(putReq(validBody()), params);

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });

  it("corpo inválido → 400, sem chamar o repositório", async () => {
    const res = await PUT(
      putReq({ workDays: [1], workStart: "25:99" }),
      params,
    );

    expect(res.status).toBe(400);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });

  it("timezone fora do padrão IANA → 400", async () => {
    const res = await PUT(
      putReq(validBody({ timezone: "Não/Existe" })),
      params,
    );

    expect(res.status).toBe(400);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });

  // ---- Fase 9.2 — meta semanal (faixa 1h–80h, null = sem meta) ----

  it("meta semanal 44h (2640min) → aceita e repassa ao repositório", async () => {
    await PUT(putReq(validBody({ weeklyTargetMinutes: 2640 })), params);

    expect(upsertScheduleMock).toHaveBeenCalledWith(
      "user-1",
      "marketing",
      expect.objectContaining({ weeklyTargetMinutes: 2640 }),
    );
  });

  it("meta semanal null (Sem meta) → aceita e repassa null (nunca preserva valor antigo por omissão)", async () => {
    await PUT(putReq(validBody({ weeklyTargetMinutes: null })), params);

    expect(upsertScheduleMock).toHaveBeenCalledWith(
      "user-1",
      "marketing",
      expect.objectContaining({ weeklyTargetMinutes: null }),
    );
  });

  it("meta semanal abaixo de 1h (< 60min) → 400", async () => {
    const res = await PUT(
      putReq(validBody({ weeklyTargetMinutes: 30 })),
      params,
    );

    expect(res.status).toBe(400);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });

  it("meta semanal acima de 80h (> 4800min) → 400", async () => {
    const res = await PUT(
      putReq(validBody({ weeklyTargetMinutes: 4801 })),
      params,
    );

    expect(res.status).toBe(400);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });

  it("meta semanal fracionada (não inteira) → 400 — não usa float", async () => {
    const res = await PUT(
      putReq(validBody({ weeklyTargetMinutes: 2640.5 })),
      params,
    );

    expect(res.status).toBe(400);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });

  it("meta semanal ausente do corpo → 400 (campo obrigatório, mesmo que nullable)", async () => {
    const body = validBody();
    delete (body as Record<string, unknown>).weeklyTargetMinutes;
    const res = await PUT(putReq(body), params);

    expect(res.status).toBe(400);
    expect(upsertScheduleMock).not.toHaveBeenCalled();
  });
});
