import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/prisma", () => ({
  prisma: { n8nConnection: { findUnique: vi.fn(async () => null) } },
}));

import { testN8nConnection, triggerWebhook } from "./client";

const BASE_URL = "https://n8n.exemplo.test";
const CF_ID = "id-ficticio.access";
const CF_SECRET = "segredo-ficticio";

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
  async () =>
    new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
);

function sentHeaders(): Record<string, string> {
  const init = fetchMock.mock.calls[0]?.[1];
  return (init?.headers ?? {}) as Record<string, string>;
}

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("N8N_CF_ACCESS_CLIENT_ID", "");
  vi.stubEnv("N8N_CF_ACCESS_CLIENT_SECRET", "");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("n8n client — service token do Cloudflare Access", () => {
  it("envia os dois headers na API /api/v1 quando as duas variáveis existem", async () => {
    vi.stubEnv("N8N_CF_ACCESS_CLIENT_ID", CF_ID);
    vi.stubEnv("N8N_CF_ACCESS_CLIENT_SECRET", CF_SECRET);

    const health = await testN8nConnection({
      baseUrl: BASE_URL,
      apiKey: "chave-n8n",
    });

    expect(health.connected).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${BASE_URL}/api/v1/workflows?limit=1`,
    );
    expect(sentHeaders()).toMatchObject({
      "X-N8N-API-KEY": "chave-n8n",
      "CF-Access-Client-Id": CF_ID,
      "CF-Access-Client-Secret": CF_SECRET,
    });
  });

  it("não envia os headers quando as variáveis não existem", async () => {
    await testN8nConnection({ baseUrl: BASE_URL, apiKey: "chave-n8n" });

    expect(sentHeaders()).not.toHaveProperty("CF-Access-Client-Id");
    expect(sentHeaders()).not.toHaveProperty("CF-Access-Client-Secret");
  });

  it("não envia nenhum header quando só uma das variáveis existe", async () => {
    vi.stubEnv("N8N_CF_ACCESS_CLIENT_ID", CF_ID);

    await testN8nConnection({ baseUrl: BASE_URL, apiKey: "chave-n8n" });

    expect(sentHeaders()).not.toHaveProperty("CF-Access-Client-Id");
    expect(sentHeaders()).not.toHaveProperty("CF-Access-Client-Secret");
  });

  it("não envia os headers no disparo de webhook, mesmo com as variáveis", async () => {
    vi.stubEnv("N8N_CF_ACCESS_CLIENT_ID", CF_ID);
    vi.stubEnv("N8N_CF_ACCESS_CLIENT_SECRET", CF_SECRET);

    await triggerWebhook(`${BASE_URL}/webhook/abc`, { ok: true });

    expect(sentHeaders()).not.toHaveProperty("CF-Access-Client-Id");
    expect(sentHeaders()).not.toHaveProperty("CF-Access-Client-Secret");
  });
});
