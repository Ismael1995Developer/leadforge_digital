/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesmo
 * padrão dos demais `*.integration.test.ts` do projeto. Cobre o que só dá
 * pra provar com banco de verdade: isolamento por tenant (uma integração
 * gravada sob outro tenantId nunca aparece pro tenant atual, mesmo
 * apontando pro mesmo clientId), e a degradação graciosa quando o provedor
 * falha (não pode derrubar o resto do painel).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- analytics/repository.integration
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn(async () => {}),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { clearAnalyticsCache } from "./cache";
import {
  getAnalyticsDashboard,
  testAnalyticsConnection,
  __setAnalyticsProviderForTests,
  __resetAnalyticsProviderForTests,
} from "./repository";
import {
  AnalyticsProviderUnavailableError,
  type AnalyticsProvider,
} from "./types";

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const PERIOD = { startAt: 0, endAt: 1_000 };

const authMock = auth as unknown as ReturnType<typeof vi.fn>;

const createdClientIds: string[] = [];

async function createTestClient(tenantId: string = TENANT_ID) {
  const client = await prisma.client.create({
    data: {
      companyName: `Teste Analytics ${Date.now()}-${Math.random()}`,
      tenantId,
      space: SPACE,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

function fakeProvider(
  overrides?: Partial<AnalyticsProvider>,
): AnalyticsProvider {
  return {
    name: "fake",
    getSummary: vi.fn(async () => ({
      visitors: 10,
      visits: 12,
      pageviews: 30,
      bounceRate: 25,
      avgVisitDurationSeconds: 60,
      pagesPerVisit: 2.5,
    })),
    getPageviewsSeries: vi.fn(async () => []),
    getMetrics: vi.fn(async () => []),
    getEventCounts: vi.fn(async () => []),
    healthCheck: vi.fn(async () => true),
    testConnection: vi.fn(async () => {}),
    ...overrides,
  };
}

afterEach(async () => {
  __resetAnalyticsProviderForTests();
  for (const clientId of createdClientIds.splice(0)) {
    await prisma.clientIntegration.deleteMany({ where: { clientId } });
    await prisma.client.delete({ where: { id: clientId } });
  }
});

beforeEach(() => {
  clearAnalyticsCache();
});

describe("getAnalyticsDashboard (integração — Postgres real)", () => {
  it("cliente sem integração Umami devolve connected:false, sem chamar o provedor", async () => {
    const client = await createTestClient();
    const provider = fakeProvider();
    __setAnalyticsProviderForTests(provider);

    const dashboard = await getAnalyticsDashboard(client.id, PERIOD);

    expect(dashboard.connected).toBe(false);
    expect(dashboard.available).toBe(false);
    expect(provider.getSummary).not.toHaveBeenCalled();
  });

  it("integração DISABLED é tratada como não conectada (kill switch por cliente)", async () => {
    const client = await createTestClient();
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        platform: "UMAMI",
        externalId: "site-abc",
        status: "DISABLED",
      },
    });
    const provider = fakeProvider();
    __setAnalyticsProviderForTests(provider);

    const dashboard = await getAnalyticsDashboard(client.id, PERIOD);

    expect(dashboard.connected).toBe(false);
    expect(provider.getSummary).not.toHaveBeenCalled();
  });

  it("integração CONNECTED consulta o provedor com o externalId certo e devolve o resumo", async () => {
    const client = await createTestClient();
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        platform: "UMAMI",
        externalId: "site-abc",
        externalName: "clientesite.com.br",
        status: "CONNECTED",
      },
    });
    const provider = fakeProvider();
    __setAnalyticsProviderForTests(provider);

    const dashboard = await getAnalyticsDashboard(client.id, PERIOD);

    expect(dashboard.connected).toBe(true);
    expect(dashboard.available).toBe(true);
    expect(dashboard.domain).toBe("clientesite.com.br");
    expect(dashboard.summary?.visitors).toBe(10);
    expect(provider.getSummary).toHaveBeenCalledWith("site-abc", PERIOD);

    const row = await prisma.clientIntegration.findFirst({
      where: { clientId: client.id, platform: "UMAMI" },
    });
    expect(row?.lastSyncAt).not.toBeNull();
    expect(row?.lastError).toBeNull();
  });

  it("isolamento de tenant: integração gravada sob OUTRO tenantId nunca aparece, mesmo mirando o mesmo clientId", async () => {
    const client = await createTestClient();
    // Simula uma linha "vazada" de outro tenant apontando pro mesmo cliente —
    // não deveria acontecer no fluxo normal (a ficha de Integrações sempre
    // grava com getCurrentTenantId() do usuário logado), mas prova que a
    // consulta do dashboard é filtrada por tenantId e não só por clientId.
    await prisma.clientIntegration.create({
      data: {
        tenantId: "outro-tenant",
        space: SPACE,
        clientId: client.id,
        platform: "UMAMI",
        externalId: "site-de-outro-tenant",
        status: "CONNECTED",
      },
    });
    const provider = fakeProvider();
    __setAnalyticsProviderForTests(provider);

    const dashboard = await getAnalyticsDashboard(client.id, PERIOD);

    expect(dashboard.connected).toBe(false);
    expect(provider.getSummary).not.toHaveBeenCalled();
  });

  it("IDOR: cliente que pertence de verdade a OUTRO tenant (Client.tenantId + ClientIntegration.tenantId ambos de outro tenant) nunca é acessível pro tenant atual", async () => {
    // Cenário mais realista que o "linha vazada" acima: aqui o CLIENTE
    // inteiro (não só a integração) pertence a outro tenant — como um
    // usuário do Tenant A tentando adivinhar/forçar o clientId de um
    // cliente do Tenant B via query string (?clientId=...).
    const foreignClient = await createTestClient("tenant-estrangeiro");
    await prisma.clientIntegration.create({
      data: {
        tenantId: "tenant-estrangeiro",
        space: SPACE,
        clientId: foreignClient.id,
        platform: "UMAMI",
        externalId: "site-do-tenant-estrangeiro",
        status: "CONNECTED",
      },
    });
    const provider = fakeProvider();
    __setAnalyticsProviderForTests(provider);

    // getCurrentTenantId() não é mockado nesta chamada — cai no default
    // "leadforge" (mesmo comportamento de um usuário autenticado comum),
    // que é justamente diferente de "tenant-estrangeiro".
    const dashboard = await getAnalyticsDashboard(foreignClient.id, PERIOD);

    expect(dashboard.connected).toBe(false);
    expect(dashboard.available).toBe(false);
    expect(dashboard.summary).toBeNull();
    expect(provider.getSummary).not.toHaveBeenCalled();
  });

  it("provedor indisponível não lança — devolve available:false com motivo seguro e grava lastError", async () => {
    const client = await createTestClient();
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        platform: "UMAMI",
        externalId: "site-abc",
        status: "CONNECTED",
      },
    });
    const provider = fakeProvider({
      getSummary: vi.fn(async () => {
        throw new AnalyticsProviderUnavailableError(
          "Umami respondeu com erro (503).",
        );
      }),
    });
    __setAnalyticsProviderForTests(provider);

    const dashboard = await getAnalyticsDashboard(client.id, PERIOD);

    expect(dashboard.connected).toBe(false);
    expect(dashboard.available).toBe(false);
    expect(dashboard.unavailableReason).toBe("Umami respondeu com erro (503).");
    expect(dashboard.summary).toBeNull();

    const row = await prisma.clientIntegration.findFirst({
      where: { clientId: client.id, platform: "UMAMI" },
    });
    expect(row?.lastError).toBe("Umami respondeu com erro (503).");
    expect(row?.status).toBe("ERROR");
  });

  it("credencial ausente no servidor NÃO suja a integração do cliente", async () => {
    // Falta de UMAMI_BASE_URL/USERNAME/PASSWORD é problema global. Se virasse
    // lastError do cliente, TODO cliente apareceria quebrado por causa de uma
    // env var — e o erro continuaria colado na linha depois de configurar o
    // servidor, porque só um sync bem-sucedido limpa o campo.
    const client = await createTestClient();
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        platform: "UMAMI",
        externalId: "site-abc",
        status: "CONNECTED",
      },
    });
    const provider = fakeProvider({
      getSummary: vi.fn(async () => {
        throw new AnalyticsProviderUnavailableError(
          "Umami não configurado (UMAMI_BASE_URL/UMAMI_USERNAME/UMAMI_PASSWORD ausentes).",
          undefined,
          "CONFIGURATION",
        );
      }),
    });
    __setAnalyticsProviderForTests(provider);

    const dashboard = await getAnalyticsDashboard(client.id, PERIOD);

    // A UI ainda é avisada — pela resposta, não pelo histórico do cliente.
    expect(dashboard.available).toBe(false);
    expect(dashboard.unavailableReason).toMatch(/não configurado/i);

    const row = await prisma.clientIntegration.findFirst({
      where: { clientId: client.id, platform: "UMAMI" },
    });
    expect(row?.lastError).toBeNull();
    expect(row?.status).toBe("CONNECTED");
  });

  it("teste de conexão com credencial ausente também não suja o cliente", async () => {
    const client = await createTestClient();
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        platform: "UMAMI",
        externalId: "site-abc",
        status: "CONNECTED",
      },
    });
    const provider = fakeProvider({
      testConnection: vi.fn(async () => {
        throw new AnalyticsProviderUnavailableError(
          "Umami não configurado no servidor.",
          undefined,
          "CONFIGURATION",
        );
      }),
    });
    __setAnalyticsProviderForTests(provider);

    const result = await testAnalyticsConnection(client.id);

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/não configurado/i);

    const row = await prisma.clientIntegration.findFirst({
      where: { clientId: client.id, platform: "UMAMI" },
    });
    expect(row?.lastError).toBeNull();
    expect(row?.status).toBe("CONNECTED");
  });

  it("teste de conexão valida o website armazenado e marca CONNECTED", async () => {
    const client = await createTestClient();
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        platform: "UMAMI",
        externalId: "site-stored",
        status: "PENDING",
      },
    });
    const provider = fakeProvider();
    __setAnalyticsProviderForTests(provider);

    const result = await testAnalyticsConnection(client.id);

    expect(result).toEqual({
      ok: true,
      status: "CONNECTED",
      message: "Conexão válida.",
    });
    expect(provider.testConnection).toHaveBeenCalledWith("site-stored");
    const row = await prisma.clientIntegration.findFirst({
      where: { clientId: client.id, platform: "UMAMI" },
    });
    expect(row?.status).toBe("CONNECTED");
    expect(row?.lastError).toBeNull();
  });

  it("teste de conexão não consulta website de outro tenant", async () => {
    const foreignClient = await createTestClient("tenant-b");
    await prisma.clientIntegration.create({
      data: {
        tenantId: "tenant-b",
        space: SPACE,
        clientId: foreignClient.id,
        platform: "UMAMI",
        externalId: "site-tenant-b",
        status: "PENDING",
      },
    });
    const provider = fakeProvider();
    __setAnalyticsProviderForTests(provider);
    authMock.mockResolvedValueOnce({ user: { tenantId: "tenant-a" } });

    const result = await testAnalyticsConnection(foreignClient.id);

    expect(result.status).toBe("NOT_CONFIGURED");
    expect(provider.testConnection).not.toHaveBeenCalled();
  });

  it("erro inesperado (não AnalyticsProviderUnavailableError) também degrada sem lançar", async () => {
    const client = await createTestClient();
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        platform: "UMAMI",
        externalId: "site-abc",
        status: "CONNECTED",
      },
    });
    const provider = fakeProvider({
      getSummary: vi.fn(async () => {
        throw new TypeError("bug interno inesperado");
      }),
    });
    __setAnalyticsProviderForTests(provider);

    const dashboard = await getAnalyticsDashboard(client.id, PERIOD);

    expect(dashboard.connected).toBe(false);
    expect(dashboard.available).toBe(false);
    expect(dashboard.unavailableReason).toBe(
      "Erro inesperado ao consultar analytics.",
    );
  });

  it("resultados são cacheados — duas chamadas seguidas no mesmo período só consultam o provedor uma vez", async () => {
    const client = await createTestClient();
    await prisma.clientIntegration.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        platform: "UMAMI",
        externalId: "site-abc",
        status: "CONNECTED",
      },
    });
    const provider = fakeProvider();
    __setAnalyticsProviderForTests(provider);

    await getAnalyticsDashboard(client.id, PERIOD);
    await getAnalyticsDashboard(client.id, PERIOD);

    expect(provider.getSummary).toHaveBeenCalledTimes(1);
  });

  it("isolamento de CACHE entre tenants: Tenant A e Tenant B com o MESMO externalId, mesmo período e mesma métrica não compartilham resultado cacheado", async () => {
    // Cenário: externalId é um valor livre digitado na ficha de Integrações
    // (não validado como único entre tenants) — dois tenants configurados
    // (por engano ou não) com o mesmo website id do Umami não podem herdar o
    // resultado cacheado um do outro.
    const SHARED_EXTERNAL_ID = "shared-umami-website-id";
    const clientA = await createTestClient("tenant-a");
    const clientB = await createTestClient("tenant-b");
    await prisma.clientIntegration.create({
      data: {
        tenantId: "tenant-a",
        space: SPACE,
        clientId: clientA.id,
        platform: "UMAMI",
        externalId: SHARED_EXTERNAL_ID,
        status: "CONNECTED",
      },
    });
    await prisma.clientIntegration.create({
      data: {
        tenantId: "tenant-b",
        space: SPACE,
        clientId: clientB.id,
        platform: "UMAMI",
        externalId: SHARED_EXTERNAL_ID,
        status: "CONNECTED",
      },
    });

    const provider = fakeProvider();
    __setAnalyticsProviderForTests(provider);

    authMock.mockResolvedValueOnce({ user: { tenantId: "tenant-a" } });
    const dashboardA = await getAnalyticsDashboard(clientA.id, PERIOD);

    authMock.mockResolvedValueOnce({ user: { tenantId: "tenant-b" } });
    const dashboardB = await getAnalyticsDashboard(clientB.id, PERIOD);

    expect(dashboardA.connected).toBe(true);
    expect(dashboardB.connected).toBe(true);
    // O ponto central: o provedor foi consultado DUAS vezes (uma por
    // tenant) — se a chave de cache fosse só externalId+período+métrica, a
    // segunda chamada teria vindo do cache da primeira (1 chamada só).
    expect(provider.getSummary).toHaveBeenCalledTimes(2);
  });
});
