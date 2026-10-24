import { describe, expect, it, vi } from "vitest";
import {
  ProviderError,
  classifyProviderFailure,
  parseRetryAfterSeconds,
  providerRetryDelaySeconds,
} from "./errors";
import {
  PROVIDER_HTTP_TIMEOUT_MS,
  assertSafeProviderTarget,
  providerFetch,
} from "./http";

const SECRET = "sk-super-secret-token";

function reply(
  status: number,
  body?: string,
  headers: Record<string, string> = {},
) {
  return vi.fn(async () => new Response(body ?? null, { status, headers }));
}

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ProviderError);
    return err as ProviderError;
  }
  throw new Error("esperava falha");
}

const base = {
  host: "api.software-y.com",
  path: "/v1/accounts",
  method: "POST" as const,
  headers: { Authorization: `Bearer ${SECRET}` },
};

describe("providerFetch — segurança da chamada", () => {
  it("sempre HTTPS no host fixo, com redirect: error e timeout de 10 s", async () => {
    const fetchImpl = reply(200, '{"ok":true}');
    const out = await providerFetch({
      ...base,
      operation: "write",
      body: { a: 1 },
      fetchImpl,
    });
    expect(out.json).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ];
    expect(String(url)).toBe("https://api.software-y.com/v1/accounts");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(PROVIDER_HTTP_TIMEOUT_MS).toBe(10_000);
  });

  it.each([
    ["http://x.com", "/a"],
    ["x.com/evil", "/a"],
    ["user@x.com", "/a"],
    ["x.com:8080", "/a"],
    ["127.0.0.1", "/a"],
    ["localhost", "/a"],
    ["api.x.com", "//evil.com/a"],
    ["api.x.com", "/a/../b"],
    ["api.x.com", "/a?x=1"],
    ["api.x.com", "/a b"],
    ["api.x.com", "/a\\b"],
    ["api.x.com", "/a@evil.com"],
    ["api.x.com", "a"],
  ])(
    "recusa alvo inseguro %s %s antes de qualquer rede",
    async (host, path) => {
      const fetchImpl = reply(200);
      expect(() => assertSafeProviderTarget(host, path)).toThrow(ProviderError);
      await failure(
        providerFetch({
          host,
          path,
          method: "GET",
          operation: "read",
          fetchImpl,
        }),
      );
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it("query é codificada e não altera o host", async () => {
    const fetchImpl = reply(200, "[]");
    await providerFetch({
      ...base,
      method: "GET",
      operation: "read",
      query: { q: "a&b=c/../" },
      fetchImpl,
    });
    const [url] = fetchImpl.mock.calls[0] as unknown as [URL];
    expect(url.host).toBe("api.software-y.com");
    expect(url.searchParams.get("q")).toBe("a&b=c/../");
  });
});

describe("providerFetch — classificação de falhas", () => {
  it("401 → AUTH_ERROR sem eco da chave nem do corpo", async () => {
    const fetchImpl = reply(401, `{"error":"bad ${SECRET}"}`);
    const err = await failure(
      providerFetch({ ...base, operation: "read", fetchImpl }),
    );
    expect(err.code).toBe("AUTH_ERROR");
    expect(JSON.stringify(err)).not.toContain(SECRET);
    expect(err.message).not.toContain(SECRET);
    expect(err.retryable).toBe(false);
  });

  it("429 repetível com Retry-After; vale até em escrita", async () => {
    const fetchImpl = reply(429, "", { "retry-after": "45" });
    const err = await failure(
      providerFetch({ ...base, operation: "write", fetchImpl }),
    );
    expect(err).toMatchObject({
      code: "RATE_LIMIT",
      retryable: true,
      retryAfterSeconds: 45,
    });
  });

  it("5xx em escrita é OUTCOME_UNKNOWN e NÃO repetível", async () => {
    const err = await failure(
      providerFetch({ ...base, operation: "write", fetchImpl: reply(503) }),
    );
    expect(err).toMatchObject({
      code: "OUTCOME_UNKNOWN",
      retryable: false,
      retryAfterSeconds: null,
    });
  });

  it("5xx em leitura é REMOTE_ERROR repetível", async () => {
    const err = await failure(
      providerFetch({
        ...base,
        method: "GET",
        operation: "read",
        fetchImpl: reply(503),
      }),
    );
    expect(err).toMatchObject({ code: "REMOTE_ERROR", retryable: true });
  });

  it("timeout e rede em escrita → OUTCOME_UNKNOWN; em leitura → repetível", async () => {
    const timeout = vi.fn(async () => {
      throw new DOMException("t", "TimeoutError");
    });
    const network = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(
      (
        await failure(
          providerFetch({ ...base, operation: "write", fetchImpl: timeout }),
        )
      ).code,
    ).toBe("OUTCOME_UNKNOWN");
    expect(
      (
        await failure(
          providerFetch({ ...base, operation: "write", fetchImpl: network }),
        )
      ).code,
    ).toBe("OUTCOME_UNKNOWN");
    expect(
      await failure(
        providerFetch({
          ...base,
          method: "GET",
          operation: "read",
          fetchImpl: timeout,
        }),
      ),
    ).toMatchObject({ code: "TIMEOUT", retryable: true });
    expect(
      await failure(
        providerFetch({
          ...base,
          method: "GET",
          operation: "read",
          fetchImpl: network,
        }),
      ),
    ).toMatchObject({ code: "NETWORK_ERROR", retryable: true });
  });

  it("2xx com corpo ilegível: escrita incerta, leitura inválida", async () => {
    expect(
      (
        await failure(
          providerFetch({
            ...base,
            operation: "write",
            fetchImpl: reply(200, "<html>"),
          }),
        )
      ).code,
    ).toBe("OUTCOME_UNKNOWN");
    expect(
      (
        await failure(
          providerFetch({
            ...base,
            method: "GET",
            operation: "read",
            fetchImpl: reply(200, "<html>"),
          }),
        )
      ).code,
    ).toBe("INVALID_RESPONSE");
  });

  it("2xx sem corpo é sucesso", async () => {
    expect(
      await providerFetch({
        ...base,
        operation: "write",
        fetchImpl: reply(204),
      }),
    ).toEqual({ status: 204, json: undefined });
  });

  it("redirect (fetch rejeita com redirect: error) nunca segue", async () => {
    const redirect = vi.fn(async () => {
      throw new TypeError("redirect mode is set to error");
    });
    expect(
      (
        await failure(
          providerFetch({ ...base, operation: "write", fetchImpl: redirect }),
        )
      ).code,
    ).toBe("OUTCOME_UNKNOWN");
  });
});

describe("retry", () => {
  it("Retry-After em segundos, data HTTP e teto de 1 h", () => {
    const now = Date.UTC(2026, 9, 21, 7, 0, 0);
    expect(parseRetryAfterSeconds("30", now)).toBe(30);
    expect(parseRetryAfterSeconds("Wed, 21 Oct 2026 07:01:00 GMT", now)).toBe(
      60,
    );
    expect(parseRetryAfterSeconds("99999", now)).toBe(3600);
    expect(parseRetryAfterSeconds("1.5", now)).toBeNull();
    expect(parseRetryAfterSeconds(null, now)).toBeNull();
  });
  it("sem Retry-After usa o backoff existente (30 s, 60 s…)", () => {
    expect(providerRetryDelaySeconds(null, 1)).toBe(30);
    expect(providerRetryDelaySeconds(null, 3)).toBe(120);
    expect(providerRetryDelaySeconds(10, 3)).toBe(10);
  });
  it("classifica 409 e 3xx como não repetíveis", () => {
    expect(classifyProviderFailure({ kind: "http", status: 409 })).toEqual({
      code: "REMOTE_ERROR",
      retryable: false,
    });
    expect(classifyProviderFailure({ kind: "http", status: 302 })).toEqual({
      code: "REMOTE_ERROR",
      retryable: false,
    });
  });
});
