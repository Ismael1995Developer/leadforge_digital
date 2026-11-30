import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZodError, z } from "zod";

vi.mock("@backend/lib/observability/logger", () => ({
  logError: vi.fn(),
}));

import { logError } from "@backend/lib/observability/logger";
import {
  getClientIp,
  handleApiError,
  NotFoundError,
  UnauthorizedError,
  ForbiddenError,
  ConflictError,
  BadRequestError,
  ServiceUnavailableError,
  TooManyRequestsError,
  toHttpErrorResponse,
} from "./api";

const logErrorMock = logError as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  logErrorMock.mockReset();
  logErrorMock.mockResolvedValue(undefined);
});

describe("handleApiError — erros de negócio esperados", () => {
  it("ZodError → 400 com issues, sem TechnicalLogEvent", async () => {
    const schema = z.object({ nome: z.string() });
    const parsed = schema.safeParse({});
    const zodError = parsed.error as ZodError;

    const res = await handleApiError(zodError);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Dados inválidos.");
    expect(body.issues).toEqual(zodError.issues);
    expect(logErrorMock).not.toHaveBeenCalled();
  });

  it.each([
    [new NotFoundError(), 404],
    [new UnauthorizedError(), 401],
    [new ForbiddenError(), 403],
    [new ConflictError(), 409],
    [new BadRequestError(), 400],
    [new ServiceUnavailableError(), 503],
  ])(
    "%s → status %i preservado, sem TechnicalLogEvent",
    async (error, status) => {
      const res = await handleApiError(error);
      expect(res.status).toBe(status);
      const body = await res.json();
      expect(body.error).toBe(error.message);
      expect(logErrorMock).not.toHaveBeenCalled();
    },
  );

  it("preserva mensagem customizada das classes de erro conhecidas", async () => {
    const res = await handleApiError(
      new NotFoundError("Proposta não encontrada"),
    );
    const body = await res.json();
    expect(body.error).toBe("Proposta não encontrada");
    expect(logErrorMock).not.toHaveBeenCalled();
  });
});

describe("handleApiError — erro inesperado", () => {
  it("responde 500 genérico e registra TechnicalLogEvent via logError", async () => {
    const err = new Error("falha de conexão com o gateway");
    const res = await handleApiError(err);

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("Erro interno do servidor.");

    expect(logErrorMock).toHaveBeenCalledTimes(1);
    const input = logErrorMock.mock.calls[0][0];
    expect(input.scope).toBe("api");
    expect(input.action).toBe("unhandled-error");
    expect(input.statusCode).toBe(500);
    expect(input.error).toBe(err);
  });

  it("normaliza exceção que não é instância de Error (thrown não padrão)", async () => {
    const res = await handleApiError({ weird: "thrown value" });
    expect(res.status).toBe(500);

    const input = logErrorMock.mock.calls[0][0];
    expect(input.message).toBe("Exceção não padrão lançada.");
    expect(input.metadata).toEqual({ thrown: { weird: "thrown value" } });
  });

  it("resposta 500 original continua funcionando mesmo se o logger falhar", async () => {
    logErrorMock.mockRejectedValueOnce(new Error("logger indisponível"));

    const res = await handleApiError(new Error("erro real da rota"));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("Erro interno do servidor.");
  });
});

describe("getClientIp — só o contrato TRUSTED_PROXY decide (SEC-009)", () => {
  function req(headers: Record<string, string>): Request {
    return new Request("https://exemplo.test/api", { headers });
  }
  const viaProxy = { TRUSTED_PROXY: "x-real-ip" };

  it("com o contrato x-real-ip, vale só o X-Real-IP gravado pelo proxy", () => {
    expect(
      getClientIp(
        req({
          "x-real-ip": "198.51.100.10",
          "cf-connecting-ip": "203.0.113.7",
          "x-forwarded-for": "192.0.2.66, 198.51.100.10",
        }),
        viaProxy,
      ),
    ).toBe("198.51.100.10");
  });

  it("CF-Connecting-IP e X-Forwarded-For sozinhos nunca viram o IP", () => {
    expect(
      getClientIp(
        req({
          "cf-connecting-ip": "203.0.113.7",
          "x-forwarded-for": "192.0.2.66",
        }),
        viaProxy,
      ),
    ).toBe("unknown");
  });

  it("valor legado cloudflare = Cloudflare → NPM: lê o X-Real-IP do NPM", () => {
    expect(
      getClientIp(
        req({ "x-real-ip": "198.51.100.10", "cf-connecting-ip": "192.0.2.99" }),
        { TRUSTED_PROXY: "cloudflare" },
      ),
    ).toBe("198.51.100.10");
  });

  it("sem contrato, nenhum cabeçalho vale (falha fechada)", () => {
    expect(
      getClientIp(
        req({
          "x-real-ip": "198.51.100.2",
          "cf-connecting-ip": "203.0.113.7",
          "x-forwarded-for": "198.51.100.9",
        }),
        {},
      ),
    ).toBe("unknown");
  });

  it("IPv6 é aceito e normalizado; lixo no cabeçalho vira unknown", () => {
    expect(
      getClientIp(req({ "x-real-ip": "2001:DB8:abcd:12::7" }), viaProxy),
    ).toBe("2001:db8:abcd:12::7");
    expect(getClientIp(req({ "x-real-ip": "<script>" }), viaProxy)).toBe(
      "unknown",
    );
  });
});

describe("toHttpErrorResponse — o mesmo mapeamento sem framework", () => {
  // O backend NestJS usa a forma neutra; o Next, a embrulhada. Para cada tipo
  // de erro, as duas têm de devolver o MESMO status e o MESMO corpo.
  const casos: [string, () => unknown][] = [
    ["ZodError", () => z.object({ nome: z.string() }).safeParse({}).error],
    ["NotFoundError", () => new NotFoundError("Cliente não encontrado.")],
    ["UnauthorizedError", () => new UnauthorizedError()],
    ["ForbiddenError", () => new ForbiddenError("Sem acesso.")],
    ["ConflictError", () => new ConflictError("Já existe.")],
    ["BadRequestError", () => new BadRequestError("Pedido inválido.")],
    ["ServiceUnavailableError", () => new ServiceUnavailableError("Fora.")],
    ["TooManyRequestsError", () => new TooManyRequestsError("Devagar.")],
    ["erro inesperado", () => new Error("detalhe interno que não pode vazar")],
    ["valor não-Error", () => "string lançada"],
  ];

  it.each(casos)(
    "%s: status e corpo idênticos aos do handleApiError",
    async (_, criar) => {
      const neutro = await toHttpErrorResponse(criar());
      const next = await handleApiError(criar());
      expect(neutro.status).toBe(next.status);
      expect(neutro.body).toEqual(await next.json());
    },
  );

  it("erro inesperado não vaza a mensagem interna no corpo", async () => {
    const r = await toHttpErrorResponse(new Error("senha=abc no stack"));
    expect(r).toEqual({
      status: 500,
      body: { error: "Erro interno do servidor." },
    });
  });
});
