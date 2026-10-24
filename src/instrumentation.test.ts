import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@backend/lib/observability/logger", () => ({
  logError: vi.fn(),
}));
vi.mock("@backend/lib/agendador/runner", () => ({
  startInternalScheduler: vi.fn(() => false),
}));

import { logError } from "@backend/lib/observability/logger";
import { startInternalScheduler } from "@backend/lib/agendador/runner";
import { register, onRequestError } from "./instrumentation";

const logErrorMock = logError as unknown as ReturnType<typeof vi.fn>;

const baseRequest = {
  path: "/api/painel/leads?token=abc123&email=cliente@example.com",
  method: "GET",
  headers: { authorization: "Bearer super-secret", cookie: "session=xyz" },
};

const baseContext = {
  routerKind: "App Router" as const,
  routePath: "/api/painel/leads",
  routeType: "route" as const,
  renderSource: undefined,
  revalidateReason: undefined,
};

const originalRuntime = process.env.NEXT_RUNTIME;

afterEach(() => {
  process.env.NEXT_RUNTIME = originalRuntime;
  vi.restoreAllMocks();
});

// Roda ANTES do bloco "runtime nodejs" de propósito: `logError` dentro de
// instrumentation.ts é uma variável de módulo só preenchida por `register()`
// quando `NEXT_RUNTIME === "nodejs"` — depois de preenchida, fica preenchida
// pelo resto da vida do módulo (não existe "unregister"). Testar o caminho
// Edge só é possível enquanto essa variável ainda não foi tocada.
describe("onRequestError — runtime edge", () => {
  it("register() não carrega o logger fora do runtime nodejs", async () => {
    process.env.NEXT_RUNTIME = "edge";
    vi.spyOn(console, "error").mockImplementation(() => {});

    await register();
    await onRequestError(new Error("erro no middleware"), baseRequest, {
      ...baseContext,
      routeType: "middleware",
    });

    expect(logErrorMock).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
    // Nem o agendador: ele usa Prisma e `os`, que não existem no Edge.
    expect(startInternalScheduler).not.toHaveBeenCalled();
  });
});

describe("register — agendador interno", () => {
  it("no runtime nodejs, entrega a decisão de ligar ao próprio agendador", async () => {
    process.env.NEXT_RUNTIME = "nodejs";
    vi.mocked(startInternalScheduler).mockClear();

    await register();

    expect(startInternalScheduler).toHaveBeenCalledTimes(1);
  });
});

describe("onRequestError — runtime nodejs", () => {
  beforeEach(async () => {
    logErrorMock.mockReset();
    logErrorMock.mockResolvedValue(undefined);
    process.env.NEXT_RUNTIME = "nodejs";
    vi.spyOn(console, "error").mockImplementation(() => {});
    // `onRequestError` só usa o logger depois de `register()` tê-lo carregado
    // (é o `register()`, não um guard dentro de `onRequestError`, que o Next
    // exclui do bundle Edge — ver comentário no topo de instrumentation.ts).
    await register();
  });

  it("erro normal chama o logger central com scope/action corretos", async () => {
    const err = new Error("falha inesperada no servidor");
    await onRequestError(err, baseRequest, baseContext);

    expect(logErrorMock).toHaveBeenCalledTimes(1);
    const input = logErrorMock.mock.calls[0][0];
    expect(input.scope).toBe("next");
    expect(input.action).toBe("request-error");
    expect(input.error).toBe(err);
  });

  it("preserva contexto seguro (routePath em padrão, method, routerKind, routeType)", async () => {
    await onRequestError(new Error("x"), baseRequest, baseContext);
    const input = logErrorMock.mock.calls[0][0];

    expect(input.path).toBe("/api/painel/leads");
    expect(input.method).toBe("GET");
    expect(input.metadata.routerKind).toBe("App Router");
    expect(input.metadata.routeType).toBe("route");
  });

  it("nunca usa o path interpolado (com query/token real) — só o padrão da rota", async () => {
    const contextWithDynamicSecret = {
      ...baseContext,
      routePath: "/api/public/contratos/[token]/assinar",
    };
    const requestWithSecretInPath = {
      ...baseRequest,
      path: "/api/public/contratos/tok_real_secret_abc/assinar",
    };
    await onRequestError(
      new Error("x"),
      requestWithSecretInPath,
      contextWithDynamicSecret,
    );
    const input = logErrorMock.mock.calls[0][0];
    expect(input.path).toBe("/api/public/contratos/[token]/assinar");
    expect(input.path).not.toContain("tok_real_secret_abc");
  });

  it("nunca envia headers (authorization/cookie) para o logger", async () => {
    await onRequestError(new Error("x"), baseRequest, baseContext);
    const input = logErrorMock.mock.calls[0][0];
    const serialized = JSON.stringify(input);
    expect(serialized).not.toContain("super-secret");
    expect(serialized).not.toContain("session=xyz");
    expect(serialized).not.toContain("headers");
  });

  it("normaliza exceção que não é Error, sem perder o valor lançado", async () => {
    const thrown = { weird: "thrown value" };
    await onRequestError(thrown, baseRequest, baseContext);
    const input = logErrorMock.mock.calls[0][0];
    expect(input.message).toBe("Exceção não padrão lançada.");
    expect(input.metadata.thrown).toEqual(thrown);
  });

  it("falha do logger não propaga — hook termina sem lançar", async () => {
    logErrorMock.mockRejectedValueOnce(new Error("logger indisponível"));
    await expect(
      onRequestError(new Error("erro real"), baseRequest, baseContext),
    ).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});
