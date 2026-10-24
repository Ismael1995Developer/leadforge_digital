import { afterEach, describe, expect, it, vi } from "vitest";
import { PostizProvider, PostizProviderError } from "./postiz-provider";

const API_KEY = "postiz-test-secret";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function provider(fetchImpl: typeof fetch, options = {}) {
  return new PostizProvider({
    baseUrl: "https://api.postiz.test/public/v1/",
    apiKey: API_KEY,
    fetchImpl,
    now: () => new Date("2026-09-14T12:00:00.000Z"),
    ...options,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("PostizProvider.testConnection", () => {
  it("não chama a rede nem expõe segredo quando a API key está ausente", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const fetchMock = vi.fn<typeof fetch>();
    const result = await new PostizProvider({
      baseUrl: "https://api.postiz.test",
      apiKey: "",
      fetchImpl: fetchMock,
    }).testConnection();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      connected: false,
      status: "NOT_CONFIGURED",
      message: "Configure POSTIZ_BASE_URL e POSTIZ_API_KEY no servidor.",
    });
    expect(JSON.stringify(result)).not.toContain(API_KEY);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("usa o endpoint oficial e o header Authorization sem devolver a chave", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse([]));
    const result = await provider(fetchMock).testConnection();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.postiz.test/public/v1/integrations",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: API_KEY }),
      }),
    );
    expect(result).toEqual({
      connected: true,
      status: "CONNECTED",
      message: "Conexão Postiz válida.",
    });
    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });

  it.each([
    [401, "AUTH"],
    [403, "FORBIDDEN"],
    [404, "NOT_FOUND"],
    [429, "RATE_LIMIT"],
    [502, "PROVIDER"],
  ] as const)("classifica HTTP %s como %s", async (httpStatus, status) => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ secret: API_KEY }, httpStatus));

    const result = await provider(fetchMock).testConnection();

    expect(result.connected).toBe(false);
    expect(result.status).toBe(status);
    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });

  it("classifica timeout/DNS como NETWORK", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("getaddrinfo ENOTFOUND secret.example"));

    await expect(provider(fetchMock).testConnection()).resolves.toMatchObject({
      connected: false,
      status: "NETWORK",
      message: "Não foi possível alcançar o Postiz.",
    });
  });
});

describe("PostizProvider groups/channels", () => {
  it("lista somente o contrato mínimo dos grupos", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse([
          { id: "group-a", name: "Cliente A", ignored: "payload grande" },
        ]),
      );

    await expect(provider(fetchMock).listGroups()).resolves.toEqual([
      { id: "group-a", name: "Cliente A" },
    ]);
  });

  it("filtra pelo group, reforça ownership e tolera redes não suportadas", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse([
        {
          id: "fb-a",
          name: "Página A",
          identifier: "facebook",
          picture: "https://cdn.example.com/a.png",
          disabled: false,
          customer: { id: "group-a", name: "Cliente A" },
        },
        {
          id: "ig-a",
          profile: "clientea",
          identifier: "instagram",
          picture: "http://inseguro.example.com/a.png",
          disabled: true,
          customer: { id: "group-a", name: "Cliente A" },
        },
        {
          id: "linkedin-a",
          name: "LinkedIn A",
          identifier: "linkedin",
          disabled: false,
          customer: { id: "group-a", name: "Cliente A" },
        },
        {
          id: "fb-b",
          name: "Página B",
          identifier: "facebook",
          disabled: false,
          customer: { id: "group-b", name: "Cliente B" },
        },
      ]),
    );

    const channels = await provider(fetchMock).listChannels("group-a");

    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.postiz.test/public/v1/integrations?group=group-a",
    );
    expect(channels).toEqual([
      expect.objectContaining({
        externalIntegrationId: "fb-a",
        network: "FACEBOOK",
        connected: true,
        supported: true,
      }),
      expect.objectContaining({
        externalIntegrationId: "ig-a",
        network: "INSTAGRAM",
        picture: null,
        connected: false,
        supported: true,
      }),
      expect.objectContaining({
        externalIntegrationId: "linkedin-a",
        network: "UNSUPPORTED",
        supported: false,
      }),
    ]);
    expect(channels).toHaveLength(3);
  });
});

describe("PostizProvider.listRecentPosts — contrato verificado na API real", () => {
  const WINDOW = {
    from: new Date("2026-09-14T06:00:00.000Z"),
    to: new Date("2026-09-14T18:00:00.000Z"),
  };

  it("envia startDate/endDate em ISO — sem eles a API real devolve 400", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ posts: [] }));

    await provider(fetchMock).listRecentPosts(WINDOW);

    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/public/v1/posts?");
    expect(url).toContain(
      `startDate=${encodeURIComponent("2026-09-14T06:00:00.000Z")}`,
    );
    expect(url).toContain(
      `endDate=${encodeURIComponent("2026-09-14T18:00:00.000Z")}`,
    );
  });

  it("lê o envelope { posts: [...] }, que é a forma real da resposta", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        posts: [
          {
            id: "post-1",
            content: "<p>Olá</p>",
            publishDate: "2026-09-14T12:00:00.000Z",
            integration: { id: "fb-a" },
          },
        ],
      }),
    );

    await expect(provider(fetchMock).listRecentPosts(WINDOW)).resolves.toEqual([
      {
        id: "post-1",
        content: "<p>Olá</p>",
        integrationId: "fb-a",
        publishedAt: new Date("2026-09-14T12:00:00.000Z"),
      },
    ]);
  });

  it("ainda aceita array na raiz, para não quebrar se a forma mudar de novo", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse([{ id: "post-1" }]));

    const posts = await provider(fetchMock).listRecentPosts(WINDOW);

    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ id: "post-1", integrationId: null });
  });

  it("forma inesperada vira erro de PROVIDER — nunca lista vazia silenciosa", async () => {
    // Lista vazia por engano seria interpretada como "não publicou" e
    // liberaria um reenvio que pode duplicar a publicação.
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ data: { items: [] } }));

    await expect(
      provider(fetchMock).listRecentPosts(WINDOW),
    ).rejects.toMatchObject({ code: "PROVIDER" });
  });

  it("400 da API (contrato recusado) não vira lista vazia", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        {
          message: ["startDate must be a valid ISO 8601 date string"],
          error: "Bad Request",
          statusCode: 400,
        },
        400,
      ),
    );

    await expect(
      provider(fetchMock).listRecentPosts(WINDOW),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("PostizProvider.createTextPost", () => {
  it("monta o contrato oficial mínimo de texto para Facebook", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse([{ postId: "post-123", integration: "fb-a" }]),
      );

    const result = await provider(fetchMock).createTextPost({
      externalIntegrationId: "fb-a",
      network: "FACEBOOK",
      content: "  Olá, mundo!  ",
    });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.postiz.test/public/v1/posts",
    );
    expect(JSON.parse(String(init.body))).toEqual({
      type: "now",
      date: "2026-09-14T12:00:00.000Z",
      shortLink: false,
      tags: [],
      posts: [
        {
          integration: { id: "fb-a" },
          value: [{ content: "Olá, mundo!", image: [] }],
          settings: { __type: "facebook" },
        },
      ],
    });
    expect(result).toEqual({
      externalPostId: "post-123",
      externalIntegrationId: "fb-a",
      status: "SUBMITTED",
    });
  });

  it.each([
    [500, true],
    [503, true],
  ] as const)(
    "trata HTTP %s numa ESCRITA como resultado incerto (o post pode ter sido criado antes do erro)",
    async (httpStatus, outcomeUnknown) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(jsonResponse({ erro: "interno" }, httpStatus));

      const error = await provider(fetchMock)
        .createTextPost({
          externalIntegrationId: "fb-a",
          network: "FACEBOOK",
          content: "Texto",
        })
        .catch((caught) => caught);

      expect(error).toMatchObject({ code: "PROVIDER", outcomeUnknown });
    },
  );

  it.each([
    [401, "AUTH"],
    [403, "FORBIDDEN"],
    [429, "RATE_LIMIT"],
  ] as const)(
    "trata HTTP %s numa escrita como recusa CONHECIDA (nada foi criado)",
    async (httpStatus, code) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(jsonResponse({ erro: "recusado" }, httpStatus));

      const error = await provider(fetchMock)
        .createTextPost({
          externalIntegrationId: "fb-a",
          network: "FACEBOOK",
          content: "Texto",
        })
        .catch((caught) => caught);

      expect(error).toMatchObject({ code, outcomeUnknown: false });
    },
  );

  it("um 5xx de LEITURA não é marcado como incerto (nada foi escrito)", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ erro: "interno" }, 500));

    const error = await provider(fetchMock)
      .listGroups()
      .catch((caught) => caught);

    expect(error).toMatchObject({ code: "PROVIDER", outcomeUnknown: false });
  });

  it("marca resultado como incerto em falha de rede e não faz retry interno", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("network failed"));

    const error = await provider(fetchMock)
      .createTextPost({
        externalIntegrationId: "fb-a",
        network: "FACEBOOK",
        content: "Uma única tentativa",
      })
      .catch((caught) => caught);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(PostizProviderError);
    expect(error).toMatchObject({ code: "NETWORK", outcomeUnknown: true });
  });
});
