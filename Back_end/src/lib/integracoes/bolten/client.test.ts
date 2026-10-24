import { afterEach, describe, expect, it, vi } from "vitest";
import type { LogInput, LogLevel } from "@backend/lib/observability/types";
import {
  BOLTEN_BASE_URL,
  BoltenClient,
  type BoltenClientOptions,
  type BoltenLogger,
} from "./client";
import { BoltenError, type BoltenErrorCode } from "./errors";
import { BoltenThrottle } from "./throttle";

const API_KEY = "bolten-test-secret-key-123";
const PROJECT_ID = "4b646f9b-edc5-4314-9219-519f8c0838a8";
const COMPONENT_ID = "8cf22145-0380-41f9-a235-1bdefbf22a35";
const ATTRIBUTE_ID = "f6f8fede-5814-49f0-8dc3-810daea7747b";

// Formatos do OpenAPI publicado (docs/architecture/bolten.md).
const PROJECTS = {
  items: [
    {
      id: PROJECT_ID,
      name: "Projeto Demo",
      created_at: "2026-09-01T12:00:00.000-03:00",
    },
  ],
  pagination: { page: 1, limit: 25, total: 1 },
};

const COMPONENTS = {
  items: [
    {
      id: COMPONENT_ID,
      name: "Gestão de contatos",
      category: "contacts",
      created_at: "2026-09-01T12:00:00.000-03:00",
      updated_at: "2026-09-02T12:00:00.000-03:00",
      discarded_at: null,
    },
  ],
  pagination: { page: 1, limit: 25, total: 1 },
};

const ENTITY_SCHEMA = {
  attributes: [
    {
      id: ATTRIBUTE_ID,
      name: "Status",
      content_type: "select",
      visibility: "show",
      mask: null,
      available_values: ["Novo", "Ganho"],
      example_value: "Novo",
    },
    {
      id: "9f435f4a-9f52-420e-a2bf-f7a99a90af77",
      name: "Telefone",
      content_type: "phone",
      visibility: "hide",
    },
  ],
};

function apiError(code: string, message = "erro") {
  return {
    code,
    path: "/clients/api/v1/projects",
    method: "GET",
    message,
    timestamp: "2026-10-07T12:00:00.000Z",
    details: [],
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function setup(
  fetchImpl: typeof fetch,
  overrides: Partial<BoltenClientOptions> = {},
) {
  const logs: Array<{ level: LogLevel; input: LogInput }> = [];
  const logger: BoltenLogger = async (level, input) => {
    logs.push({ level, input });
  };
  const throttle = new BoltenThrottle({ maxRequests: 1000 });
  const client = new BoltenClient({
    apiKey: API_KEY,
    fetchImpl,
    throttle,
    logger,
    ...overrides,
  });
  return { client, logs, throttle };
}

async function expectBoltenError(
  promise: Promise<unknown>,
  code: BoltenErrorCode,
): Promise<BoltenError> {
  const error = await promise.then(
    () => {
      throw new Error("esperava falhar");
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BoltenError);
  expect((error as BoltenError).code).toBe(code);
  return error as BoltenError;
}

/** Tudo que pode vazar: mensagem, stack, campos do erro e os logs. */
function exposed(error: unknown, logs: unknown): string {
  const e = error as Error;
  return JSON.stringify({
    message: e?.message,
    stack: e?.stack,
    fields: { ...(e as object) },
    logs,
  });
}

function requestOf(fetchMock: { mock: { calls: unknown[][] } }, call = 0) {
  const [url, init] = fetchMock.mock.calls[call] as [string, RequestInit];
  return { url, init, headers: init.headers as Record<string, string> };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("configuração", () => {
  it("sem chave: CONFIG_ERROR, nenhuma chamada sai e nada é logado", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { client, logs } = setup(fetchMock, { apiKey: "" });

    expect(client.isConfigured()).toBe(false);
    const error = await expectBoltenError(
      client.listProjects(),
      "CONFIG_ERROR",
    );
    expect(error.retryable).toBe(false);
    expect(error.message).toContain("BOLTEN_API_KEY");
    await expectBoltenError(
      client.getContactsSchema(COMPONENT_ID),
      "CONFIG_ERROR",
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
  });

  it("lê BOLTEN_API_KEY do ambiente quando não é passada", async () => {
    vi.stubEnv("BOLTEN_API_KEY", "  chave-do-ambiente  ");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(PROJECTS));
    const client = new BoltenClient({
      fetchImpl: fetchMock,
      throttle: new BoltenThrottle({ maxRequests: 1000 }),
      logger: async () => {},
    });

    expect(client.isConfigured()).toBe(true);
    await client.listProjects();
    expect(requestOf(fetchMock).headers.Authorization).toBe(
      "Bearer chave-do-ambiente",
    );
  });

  it("a base URL é fixa: nenhuma opção a troca", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(PROJECTS));
    const { client } = setup(fetchMock, {
      ...({ baseUrl: "https://evil.example" } as object),
    });

    await client.listProjects();
    expect(BOLTEN_BASE_URL).toBe("https://app.bolten.io");
    expect(requestOf(fetchMock).url).toBe(
      "https://app.bolten.io/clients/api/v1/projects",
    );
  });
});

describe("autenticação", () => {
  it("envia Bearer, aceita só JSON, recusa redirect, sem cache e com timeout", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(PROJECTS));
    const { client } = setup(fetchMock);

    await client.listProjects();

    const { init, headers } = requestOf(fetchMock);
    expect(init.method).toBe("GET");
    expect(headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(headers.Accept).toBe("application/json");
    expect(init.redirect).toBe("error");
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.body).toBeUndefined();
  });

  it("a chave nunca aparece no erro nem no log, mesmo se a Bolten a ecoar", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse(
          apiError("unauthorized", `chave ${API_KEY} inválida`),
          401,
        ),
      );
    const { client, logs } = setup(fetchMock);

    const error = await expectBoltenError(client.listProjects(), "AUTH_ERROR");

    expect(exposed(error, logs)).not.toContain(API_KEY);
    expect(exposed(error, logs)).not.toContain("inválida");
    expect(JSON.stringify(client)).not.toContain(API_KEY);
    expect(logs[0].level).toBe("CRITICAL");
    expect(logs[0].input.action).toBe("bolten.auth_error");
  });
});

describe("respostas HTTP", () => {
  it("200 válido devolve o DTO mapeado", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(PROJECTS));
    const { client } = setup(fetchMock);

    await expect(client.listProjects()).resolves.toEqual({
      items: [
        {
          id: PROJECT_ID,
          name: "Projeto Demo",
          createdAt: "2026-09-01T12:00:00.000-03:00",
        },
      ],
      pagination: { page: 1, limit: 25, total: 1 },
      truncated: false,
    });
  });

  it("JSON inválido vira INVALID_RESPONSE, sem repetir", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("<html>gateway</html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    );
    const { client, logs } = setup(fetchMock);

    const error = await expectBoltenError(
      client.listProjects(),
      "INVALID_RESPONSE",
    );
    expect(error.retryable).toBe(false);
    expect(logs[0].input.action).toBe("bolten.invalid_response");
    expect(logs[0].input.metadata).toMatchObject({ reason: "json" });
    expect(JSON.stringify(logs)).not.toContain("gateway");
  });

  it("schema inesperado vira INVALID_RESPONSE e o log diz ONDE, nunca o valor", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        items: [
          { id: "nao-e-uuid", name: "Maria Souza", email: "maria@x.com" },
        ],
        pagination: { page: 1, limit: 25, total: 1 },
      }),
    );
    const { client, logs } = setup(fetchMock);

    await expectBoltenError(client.listProjects(), "INVALID_RESPONSE");

    const metadata = logs[0].input.metadata as {
      reason: string;
      issues: Array<{ path: string }>;
    };
    expect(metadata.reason).toBe("schema");
    expect(metadata.issues[0].path).toBe("items.0.id");
    const logged = JSON.stringify(logs);
    expect(logged).not.toContain("nao-e-uuid");
    expect(logged).not.toContain("Maria");
    expect(logged).not.toContain("maria@x.com");
  });

  it("redirect: o fetch recusa (redirect: error) e vira NETWORK_ERROR", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(
      new TypeError("fetch failed", {
        cause: new Error("unexpected redirect"),
      }),
    );
    const { client } = setup(fetchMock);

    const error = await expectBoltenError(
      client.listProjects(),
      "NETWORK_ERROR",
    );
    expect(error.retryable).toBe(true);
  });

  it("redirect: um 3xx que chegue mesmo assim é recusado e não segue", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { Location: "https://evil.example/roubar" },
      }),
    );
    const { client, logs } = setup(fetchMock);

    const error = await expectBoltenError(
      client.listProjects(),
      "REMOTE_ERROR",
    );
    expect(error.retryable).toBe(false);
    expect(error.httpStatus).toBe(302);
    expect(error.message).toContain("redirect");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logs)).not.toContain("evil.example");
  });

  it("timeout: aborta no prazo e vira TIMEOUT repetível", async () => {
    const fetchMock = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason),
          );
        }),
    );
    const { client, logs } = setup(fetchMock, { timeoutMs: 20 });

    const error = await expectBoltenError(client.listProjects(), "TIMEOUT");
    expect(error.retryable).toBe(true);
    expect(error.retryAfterSeconds).toBe(30);
    expect(logs[0].input.action).toBe("bolten.read.failure");
    expect(logs[0].input.metadata).toMatchObject({ failure: "timeout" });
  });

  it("timeout no meio do corpo é TIMEOUT, não resposta inválida", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(
              new DOMException("tempo esgotado", "TimeoutError"),
            );
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const { client } = setup(fetchMock);

    const error = await expectBoltenError(client.listProjects(), "TIMEOUT");
    expect(error.retryable).toBe(true);
  });

  it("erro de rede vira NETWORK_ERROR repetível, sem detalhe do erro no log", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("getaddrinfo ENOTFOUND app.bolten.io"));
    const { client, logs } = setup(fetchMock);

    const error = await expectBoltenError(
      client.listProjects(),
      "NETWORK_ERROR",
    );
    expect(error.retryable).toBe(true);
    expect(JSON.stringify(logs)).not.toContain("ENOTFOUND");
  });
});

describe("status HTTP", () => {
  it.each([
    [400, "VALIDATION_ERROR", false],
    [401, "AUTH_ERROR", false],
    [403, "FORBIDDEN", false],
    [404, "NOT_FOUND", false],
    [409, "REMOTE_ERROR", false],
    [422, "VALIDATION_ERROR", false],
    [429, "RATE_LIMIT", true],
    [500, "REMOTE_ERROR", true],
  ] as const)(
    "HTTP %s → %s (retryable %s)",
    async (status, code, retryable) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(jsonResponse(apiError("bolten_code"), status));
      const { client } = setup(fetchMock);

      const error = await expectBoltenError(client.listProjects(), code);
      expect(error.httpStatus).toBe(status);
      expect(error.retryable).toBe(retryable);
      expect(error.retryAfterSeconds === null).toBe(!retryable);
      expect(error.boltenErrorCode).toBe("bolten_code");
    },
  );

  it("status sem corpo ApiError (não documentado) também é classificado", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("Not Found", { status: 404 }));
    const { client } = setup(fetchMock);

    const error = await expectBoltenError(client.listProjects(), "NOT_FOUND");
    expect(error.boltenErrorCode).toBeUndefined();
  });

  it("código de erro da Bolten com caracteres estranhos não vai para o log", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(apiError("maria@x.com <script>"), 400));
    const { client, logs } = setup(fetchMock);

    const error = await expectBoltenError(
      client.listProjects(),
      "VALIDATION_ERROR",
    );
    expect(error.boltenErrorCode).toBeUndefined();
    expect(JSON.stringify(logs)).not.toContain("maria@x.com");
  });

  it("nível e ação do log por tipo de falha", async () => {
    const cases: Array<[number, LogLevel, string]> = [
      [401, "CRITICAL", "bolten.auth_error"],
      [403, "ERROR", "bolten.auth_error"],
      [429, "WARN", "bolten.rate_limit"],
      [500, "WARN", "bolten.read.failure"],
      [404, "ERROR", "bolten.read.failure"],
    ];
    for (const [status, level, action] of cases) {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(jsonResponse(apiError("x"), status));
      const { client, logs } = setup(fetchMock);
      await client.listProjects().catch(() => undefined);
      expect(logs[0], `HTTP ${status}`).toMatchObject({
        level,
        input: { scope: "bolten", action, statusCode: status },
      });
    }
  });
});

describe("limitador", () => {
  it("429 com Retry-After: usa o header e pausa as próximas chamadas", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(apiError("too_many_requests"), 429, {
        "Retry-After": "12",
      }),
    );
    const { client, logs } = setup(fetchMock);

    const error = await expectBoltenError(client.listProjects(), "RATE_LIMIT");
    expect(error.retryAfterSeconds).toBe(12);

    // A próxima nem sai: recusa local, sem gastar outra resposta 429.
    const next = await expectBoltenError(client.listProjects(), "RATE_LIMIT");
    expect(next.httpStatus).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logs[1].input.action).toBe("bolten.rate_limit");
    expect(logs[1].input.metadata).toMatchObject({ local: true });
  });

  it("429 sem Retry-After: usa o backoff de retry-policy.ts (30 s)", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(apiError("too_many_requests"), 429));
    const { client } = setup(fetchMock);

    const error = await expectBoltenError(client.listProjects(), "RATE_LIMIT");
    expect(error.retryAfterSeconds).toBe(30);
  });

  it("toda chamada pede vaga ao limitador antes de sair", async () => {
    let t = 0;
    const sleeps: number[] = [];
    const throttle = new BoltenThrottle({
      now: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
    });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => jsonResponse(PROJECTS));
    const { client } = setup(fetchMock, { throttle });

    await Promise.all(Array.from({ length: 9 }, () => client.listProjects()));

    expect(fetchMock).toHaveBeenCalledTimes(9);
    // 8 vagas por janela: a 9ª esperou a janela de 10 s.
    expect(sleeps).toEqual([10_000]);
  });

  it("id inválido não consome vaga nem chama a Bolten", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { client, throttle } = setup(fetchMock);
    const acquire = vi.spyOn(throttle, "acquire");

    await expectBoltenError(
      client.listProjectComponents("../../admin"),
      "VALIDATION_ERROR",
    );
    expect(acquire).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("projetos", () => {
  it("lista válida, marcando truncated quando o total passa do que veio", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        ...PROJECTS,
        pagination: { page: 1, limit: 1, total: 3 },
      }),
    );
    const { client } = setup(fetchMock);

    const page = await client.listProjects();
    expect(page.items).toHaveLength(1);
    expect(page.truncated).toBe(true);
  });

  it("resposta sem paginação é inválida", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ items: PROJECTS.items }));
    const { client } = setup(fetchMock);

    await expectBoltenError(client.listProjects(), "INVALID_RESPONSE");
  });
});

describe("módulos do projeto", () => {
  it("lista válida, no path documentado", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(COMPONENTS));
    const { client } = setup(fetchMock);

    const page = await client.listProjectComponents(PROJECT_ID);

    expect(requestOf(fetchMock).url).toBe(
      `https://app.bolten.io/clients/api/v1/projects/${PROJECT_ID}/components`,
    );
    expect(page.items[0]).toEqual({
      id: COMPONENT_ID,
      name: "Gestão de contatos",
      category: "contacts",
      createdAt: "2026-09-01T12:00:00.000-03:00",
      updatedAt: "2026-09-02T12:00:00.000-03:00",
      discardedAt: undefined,
    });
  });

  it.each([
    "",
    "123",
    "../../admin",
    `${PROJECT_ID}/../x`,
    `${PROJECT_ID}?a=1`,
  ])("projectId inválido (%j) é recusado antes do fetch", async (projectId) => {
    const fetchMock = vi.fn<typeof fetch>();
    const { client } = setup(fetchMock);

    await expectBoltenError(
      client.listProjectComponents(projectId),
      "VALIDATION_ERROR",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("schemas dinâmicos", () => {
  it("Contacts: path documentado e atributos mapeados", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(ENTITY_SCHEMA));
    const { client } = setup(fetchMock);

    const schema = await client.getContactsSchema(COMPONENT_ID);

    expect(requestOf(fetchMock).url).toBe(
      `https://app.bolten.io/contact/api/v1/${COMPONENT_ID}/schema`,
    );
    expect(schema.attributes).toEqual([
      {
        id: ATTRIBUTE_ID,
        name: "Status",
        contentType: "select",
        visibility: "show",
        mask: undefined,
        availableValues: ["Novo", "Ganho"],
        exampleValue: "Novo",
      },
      {
        id: "9f435f4a-9f52-420e-a2bf-f7a99a90af77",
        name: "Telefone",
        contentType: "phone",
        visibility: "hide",
        mask: undefined,
        availableValues: undefined,
        exampleValue: undefined,
      },
    ]);
  });

  it("Opportunities: path documentado", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(ENTITY_SCHEMA));
    const { client } = setup(fetchMock);

    const schema = await client.getOpportunitiesSchema(COMPONENT_ID);

    expect(requestOf(fetchMock).url).toBe(
      `https://app.bolten.io/kanban/api/v1/${COMPONENT_ID}/schema`,
    );
    expect(schema.attributes.map((a) => a.name)).toEqual([
      "Status",
      "Telefone",
    ]);
  });

  it.each([
    [
      "visibility fora do documentado",
      {
        attributes: [{ ...ENTITY_SCHEMA.attributes[0], visibility: "secret" }],
      },
    ],
    [
      "atributo sem name",
      { attributes: [{ ...ENTITY_SCHEMA.attributes[0], name: "" }] },
    ],
    ["sem attributes", { campos: [] }],
  ])("resposta inválida (%s) falha tipada", async (_caso, body) => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(body));
    const { client } = setup(fetchMock);

    await expectBoltenError(
      client.getOpportunitiesSchema(COMPONENT_ID),
      "INVALID_RESPONSE",
    );
  });

  it("componentId inválido é recusado antes do fetch", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { client } = setup(fetchMock);

    await expectBoltenError(
      client.getContactsSchema("abc"),
      "VALIDATION_ERROR",
    );
    await expectBoltenError(
      client.getOpportunitiesSchema(`${COMPONENT_ID}/x`),
      "VALIDATION_ERROR",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("log", () => {
  it("sucesso: INFO com endpoint, status, duração e id mascarado", async () => {
    let t = 1_000;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      t += 42;
      return jsonResponse(ENTITY_SCHEMA);
    });
    const { client, logs } = setup(fetchMock, { now: () => t });

    await client.getContactsSchema(COMPONENT_ID, { requestId: "req-1" });

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      level: "INFO",
      input: {
        scope: "bolten",
        action: "bolten.read.success",
        requestId: "req-1",
        method: "GET",
        path: "/contact/api/v1/{component_id}/schema",
        statusCode: 200,
        metadata: {
          endpoint: "contacts.schema",
          componentId: "8cf22145…",
          httpStatus: 200,
          durationMs: 42,
          attributes: 2,
        },
      },
    });
    const logged = JSON.stringify(logs);
    expect(logged).not.toContain(COMPONENT_ID);
    expect(logged).not.toContain(API_KEY);
    // Nomes de campo e valores aceitos ficam fora do log.
    expect(logged).not.toContain("Telefone");
  });

  it("um logger que lança não derruba a leitura", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(PROJECTS));
    const { client } = setup(fetchMock, {
      logger: async () => {
        throw new Error("logger quebrado");
      },
    });

    await expect(client.listProjects()).resolves.toMatchObject({
      truncated: false,
    });
  });
});
