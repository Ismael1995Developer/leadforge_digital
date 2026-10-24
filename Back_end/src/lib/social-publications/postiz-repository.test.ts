import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api";

const mocks = vi.hoisted(() => ({
  clientFindFirst: vi.fn(),
  integrationFindFirst: vi.fn(),
  integrationUpsert: vi.fn(),
  integrationUpdate: vi.fn(),
  hasEntitlement: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    client: { findFirst: mocks.clientFindFirst },
    clientIntegration: {
      findFirst: mocks.integrationFindFirst,
      upsert: mocks.integrationUpsert,
      update: mocks.integrationUpdate,
    },
  },
}));

vi.mock("@backend/lib/external-addons/entitlements", () => ({
  hasActiveFeatureEntitlement: mocks.hasEntitlement,
}));

vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: mocks.logWarn,
}));

import {
  configurePostizClientMapping,
  getPostizPublishTarget,
  listPostizChannelsForClient,
  providerModeFromMapping,
  resolveSocialPublishingProvider,
  selectPostizChannelForClient,
} from "./postiz-repository";

const scope = {
  tenantId: "tenant-a",
  space: "marketing",
  clientId: "client-a",
};

function mapping(overrides: Record<string, unknown> = {}) {
  return {
    id: "mapping-a",
    tenantId: scope.tenantId,
    space: scope.space,
    clientId: scope.clientId,
    platform: "POSTIZ",
    externalId: "group-a",
    externalName: "Cliente A",
    status: "CONNECTED",
    config: { publishingProvider: "POSTIZ" },
    lastSyncAt: null,
    lastError: null,
    createdById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.clientFindFirst.mockResolvedValue({ id: scope.clientId });
  mocks.hasEntitlement.mockResolvedValue(true);
  mocks.integrationUpsert.mockResolvedValue(mapping());
  mocks.integrationUpdate.mockResolvedValue(mapping());
});

/** Duas Páginas do Facebook no MESMO grupo — o caso que proíbe escolha
 *  automática (qual das duas seria "a certa"?). */
const TWO_FACEBOOK_PAGES = [
  {
    externalIntegrationId: "fb-a",
    provider: "facebook",
    network: "FACEBOOK",
    displayName: "Página A",
    picture: null,
    connected: true,
    status: "CONNECTED",
    supported: true,
  },
  {
    externalIntegrationId: "fb-b",
    provider: "facebook",
    network: "FACEBOOK",
    displayName: "Página B",
    picture: null,
    connected: true,
    status: "CONNECTED",
    supported: true,
  },
];

describe("providerModeFromMapping", () => {
  it("mantém LEGACY por padrão e só ativa POSTIZ por opt-in explícito", () => {
    expect(providerModeFromMapping(null)).toBe("LEGACY");
    expect(providerModeFromMapping(mapping({ config: null }) as never)).toBe(
      "LEGACY",
    );
    expect(providerModeFromMapping(mapping() as never)).toBe("POSTIZ");
    expect(
      providerModeFromMapping(mapping({ status: "DISABLED" }) as never),
    ).toBe("LEGACY");
  });
});

describe("resolveSocialPublishingProvider", () => {
  it("preserva o provider legado sem exigir entitlement Postiz", async () => {
    mocks.integrationFindFirst.mockResolvedValue(null);

    await expect(resolveSocialPublishingProvider(scope)).resolves.toBe(
      "LEGACY",
    );
    expect(mocks.hasEntitlement).not.toHaveBeenCalled();
  });

  it("permite POSTIZ somente com entitlement no mesmo tenant/space/client", async () => {
    mocks.integrationFindFirst.mockResolvedValue(mapping());

    await expect(resolveSocialPublishingProvider(scope)).resolves.toBe(
      "POSTIZ",
    );
    expect(mocks.clientFindFirst).toHaveBeenCalledWith({
      where: {
        id: "client-a",
        tenantId: "tenant-a",
        space: "marketing",
        deletedAt: null,
      },
      select: { id: true },
    });
    expect(mocks.integrationFindFirst).toHaveBeenCalledWith({
      where: {
        tenantId: "tenant-a",
        space: "marketing",
        clientId: "client-a",
        platform: "POSTIZ",
        deletedAt: null,
      },
    });
    expect(mocks.hasEntitlement).toHaveBeenCalledWith(
      "client-a",
      "social.publishing",
      "marketing",
      "tenant-a",
    );
  });

  it("bloqueia opt-in POSTIZ sem entitlement", async () => {
    mocks.integrationFindFirst.mockResolvedValue(mapping());
    mocks.hasEntitlement.mockResolvedValue(false);

    await expect(resolveSocialPublishingProvider(scope)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("não revela cliente de outro tenant como existente", async () => {
    mocks.clientFindFirst.mockResolvedValue(null);

    await expect(resolveSocialPublishingProvider(scope)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(mocks.integrationFindFirst).not.toHaveBeenCalled();
  });
});

describe("configurePostizClientMapping", () => {
  const provider = {
    listGroups: vi.fn(),
    listChannels: vi.fn(),
  };

  beforeEach(() => {
    provider.listGroups.mockResolvedValue([
      { id: "group-a", name: "Cliente A" },
    ]);
  });

  it("persiste ID estável e feature flag sem credencial ou payload bruto", async () => {
    mocks.integrationFindFirst.mockResolvedValue(null);

    const result = await configurePostizClientMapping(
      scope,
      { groupId: "group-a", enabled: true },
      provider,
    );

    expect(result).toEqual({
      configured: true,
      enabled: true,
      groupName: "Cliente A",
      status: "CONNECTED",
    });
    expect(mocks.integrationUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          tenantId: "tenant-a",
          space: "marketing",
          clientId: "client-a",
          platform: "POSTIZ",
          externalId: "group-a",
          externalName: "Cliente A",
          config: { publishingProvider: "POSTIZ" },
        }),
      }),
    );
    expect(JSON.stringify(mocks.integrationUpsert.mock.calls)).not.toMatch(
      /apiKey|authorization|token|secret/i,
    );
  });

  it("impede o mesmo grupo de ser atribuído a outro cliente", async () => {
    mocks.integrationFindFirst.mockResolvedValue({ id: "mapping-client-b" });

    await expect(
      configurePostizClientMapping(
        scope,
        { groupId: "group-a", enabled: true },
        provider,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(mocks.integrationUpsert).not.toHaveBeenCalled();
  });

  it("sem entitlement não chega a chamar o Postiz", async () => {
    mocks.hasEntitlement.mockResolvedValue(false);

    await expect(
      configurePostizClientMapping(
        scope,
        { groupId: "group-a", enabled: true },
        provider,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(provider.listGroups).not.toHaveBeenCalled();
    expect(mocks.integrationUpsert).not.toHaveBeenCalled();
  });

  it("regravar o MESMO grupo preserva a conta já escolhida por canal", async () => {
    mocks.integrationFindFirst.mockImplementation(
      async ({ where }: { where: Record<string, unknown> }) =>
        // 1ª chamada: checagem de grupo tomado por outro cliente; 2ª: mapping atual.
        where.NOT
          ? null
          : mapping({
              config: {
                publishingProvider: "POSTIZ",
                channels: {
                  FACEBOOK: {
                    externalIntegrationId: "fb-a",
                    displayName: "Página A",
                  },
                },
              },
            }),
    );

    await configurePostizClientMapping(
      scope,
      { groupId: "group-a", enabled: true },
      provider,
    );

    expect(mocks.integrationUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          config: {
            publishingProvider: "POSTIZ",
            channels: {
              FACEBOOK: {
                externalIntegrationId: "fb-a",
                displayName: "Página A",
              },
            },
          },
        }),
      }),
    );
  });

  it("trocar de grupo descarta escolhas antigas (apontariam pra outro grupo)", async () => {
    provider.listGroups.mockResolvedValue([
      { id: "group-novo", name: "Cliente A (novo)" },
    ]);
    mocks.integrationFindFirst.mockImplementation(
      async ({ where }: { where: Record<string, unknown> }) =>
        where.NOT
          ? null
          : mapping({
              externalId: "group-antigo",
              config: {
                publishingProvider: "POSTIZ",
                channels: {
                  FACEBOOK: {
                    externalIntegrationId: "fb-antigo",
                    displayName: "Antiga",
                  },
                },
              },
            }),
    );

    await configurePostizClientMapping(
      scope,
      { groupId: "group-novo", enabled: true },
      provider,
    );

    expect(mocks.integrationUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          config: { publishingProvider: "POSTIZ" },
        }),
      }),
    );
  });
});

describe("selectPostizChannelForClient — escolha explícita de conta", () => {
  function lister(channels: unknown[] = TWO_FACEBOOK_PAGES) {
    return { listChannels: vi.fn().mockResolvedValue(channels) };
  }

  beforeEach(() => {
    mocks.integrationFindFirst.mockResolvedValue(mapping());
  });

  it("persiste a conta escolhida quando ela pertence ao grupo do cliente", async () => {
    const provider = lister();

    const result = await selectPostizChannelForClient(
      scope,
      { channel: "FACEBOOK", externalIntegrationId: "fb-b" },
      provider,
    );

    expect(provider.listChannels).toHaveBeenCalledWith("group-a");
    expect(result).toEqual({
      channel: "FACEBOOK",
      externalIntegrationId: "fb-b",
      displayName: "Página B",
    });
    expect(mocks.integrationUpdate).toHaveBeenCalledWith({
      where: { id: "mapping-a" },
      data: {
        config: {
          publishingProvider: "POSTIZ",
          channels: {
            FACEBOOK: {
              externalIntegrationId: "fb-b",
              displayName: "Página B",
            },
          },
        },
      },
    });
  });

  it("recusa integrationId que o navegador inventou (não está no grupo)", async () => {
    await expect(
      selectPostizChannelForClient(
        scope,
        { channel: "FACEBOOK", externalIntegrationId: "fb-de-outro-cliente" },
        lister(),
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(mocks.integrationUpdate).not.toHaveBeenCalled();
  });

  it("recusa conta cuja rede não é a selecionada", async () => {
    await expect(
      selectPostizChannelForClient(
        scope,
        { channel: "INSTAGRAM", externalIntegrationId: "fb-a" },
        lister(),
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(mocks.integrationUpdate).not.toHaveBeenCalled();
  });

  it("recusa conta desconectada no Postiz", async () => {
    await expect(
      selectPostizChannelForClient(
        scope,
        { channel: "FACEBOOK", externalIntegrationId: "fb-a" },
        lister([{ ...TWO_FACEBOOK_PAGES[0], connected: false }]),
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("recusa rede ainda não publicável", async () => {
    await expect(
      selectPostizChannelForClient(
        scope,
        { channel: "FACEBOOK", externalIntegrationId: "li-a" },
        lister([
          {
            ...TWO_FACEBOOK_PAGES[0],
            externalIntegrationId: "li-a",
            network: "FACEBOOK",
            supported: false,
          },
        ]),
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("sem entitlement não chega a listar canais", async () => {
    mocks.hasEntitlement.mockResolvedValue(false);
    const provider = lister();

    await expect(
      selectPostizChannelForClient(
        scope,
        { channel: "FACEBOOK", externalIntegrationId: "fb-a" },
        provider,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(provider.listChannels).not.toHaveBeenCalled();
  });

  it("cliente sem opt-in POSTIZ não escolhe canal", async () => {
    mocks.integrationFindFirst.mockResolvedValue(
      mapping({ config: { publishingProvider: "LEGACY" } }),
    );

    await expect(
      selectPostizChannelForClient(
        scope,
        { channel: "FACEBOOK", externalIntegrationId: "fb-a" },
        lister(),
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("getPostizPublishTarget — revalida a escolha no envio", () => {
  const selected = {
    publishingProvider: "POSTIZ",
    channels: {
      FACEBOOK: { externalIntegrationId: "fb-b", displayName: "Página B" },
    },
  };

  it("com duas contas e NENHUMA escolhida, exige escolha em vez de eleger a primeira", async () => {
    mocks.integrationFindFirst.mockResolvedValue(mapping());
    const provider = {
      listChannels: vi.fn().mockResolvedValue(TWO_FACEBOOK_PAGES),
    };

    await expect(
      getPostizPublishTarget(scope, "FACEBOOK", provider),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(provider.listChannels).not.toHaveBeenCalled();
  });

  it("devolve exatamente a conta escolhida, não a primeira da lista", async () => {
    mocks.integrationFindFirst.mockResolvedValue(mapping({ config: selected }));

    await expect(
      getPostizPublishTarget(scope, "FACEBOOK", {
        listChannels: vi.fn().mockResolvedValue(TWO_FACEBOOK_PAGES),
      }),
    ).resolves.toEqual({
      externalIntegrationId: "fb-b",
      displayName: "Página B",
    });
  });

  it("escolha que saiu do grupo falha no envio em vez de publicar no lugar errado", async () => {
    mocks.integrationFindFirst.mockResolvedValue(mapping({ config: selected }));

    await expect(
      getPostizPublishTarget(scope, "FACEBOOK", {
        listChannels: vi.fn().mockResolvedValue([TWO_FACEBOOK_PAGES[0]]),
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("escolha desconectada falha no envio", async () => {
    mocks.integrationFindFirst.mockResolvedValue(mapping({ config: selected }));

    await expect(
      getPostizPublishTarget(scope, "FACEBOOK", {
        listChannels: vi
          .fn()
          .mockResolvedValue([{ ...TWO_FACEBOOK_PAGES[1], connected: false }]),
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("sem entitlement não resolve alvo de publicação", async () => {
    mocks.integrationFindFirst.mockResolvedValue(mapping({ config: selected }));
    mocks.hasEntitlement.mockResolvedValue(false);
    const provider = { listChannels: vi.fn() };

    await expect(
      getPostizPublishTarget(scope, "FACEBOOK", provider),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(provider.listChannels).not.toHaveBeenCalled();
  });

  it("config corrompida degrada para 'nada escolhido', nunca para um ID inválido", async () => {
    mocks.integrationFindFirst.mockResolvedValue(
      mapping({
        config: { publishingProvider: "POSTIZ", channels: { FACEBOOK: 42 } },
      }),
    );

    await expect(
      getPostizPublishTarget(scope, "FACEBOOK", {
        listChannels: vi.fn().mockResolvedValue(TWO_FACEBOOK_PAGES),
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("listPostizChannelsForClient", () => {
  it("resolve o group pelo vínculo escopado e nunca por integrationId externo", async () => {
    mocks.integrationFindFirst.mockResolvedValue(mapping());
    const provider = {
      listGroups: vi.fn(),
      listChannels: vi.fn().mockResolvedValue([
        {
          externalIntegrationId: "fb-a",
          provider: "facebook",
          network: "FACEBOOK",
          displayName: "Página A",
          picture: null,
          connected: true,
          status: "CONNECTED",
          supported: true,
        },
      ]),
    };

    const result = await listPostizChannelsForClient(scope, provider);

    expect(provider.listChannels).toHaveBeenCalledWith("group-a");
    expect(result).toMatchObject({
      provider: "POSTIZ",
      entitlement: "ACTIVE",
      available: true,
      channels: [expect.objectContaining({ externalIntegrationId: "fb-a" })],
    });
  });

  it("nega listagem sem entitlement antes de chamar o provider", async () => {
    mocks.hasEntitlement.mockResolvedValue(false);
    const provider = { listGroups: vi.fn(), listChannels: vi.fn() };

    await expect(
      listPostizChannelsForClient(scope, provider),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(provider.listChannels).not.toHaveBeenCalled();
  });
});

describe("isolamento entre tenants", () => {
  /** Escopo do tenant B pedindo um recurso que pertence ao tenant A. */
  const otherTenant = { ...scope, tenantId: "tenant-b" };

  const lister = () => ({
    listChannels: vi.fn().mockResolvedValue(TWO_FACEBOOK_PAGES),
  });

  it("cliente de outro tenant não existe — nem chega a consultar o vínculo", async () => {
    // assertClientInScope filtra por tenantId+space: o Client do tenant A
    // simplesmente não é encontrado pelo escopo do tenant B.
    mocks.clientFindFirst.mockResolvedValue(null);
    const provider = lister();

    await expect(
      listPostizChannelsForClient(otherTenant, provider),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      selectPostizChannelForClient(
        otherTenant,
        { channel: "FACEBOOK", externalIntegrationId: "fb-a" },
        provider,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getPostizPublishTarget(otherTenant, "FACEBOOK", provider),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(provider.listChannels).not.toHaveBeenCalled();
    expect(mocks.integrationFindFirst).not.toHaveBeenCalled();
  });

  it("o vínculo POSTIZ é sempre buscado pelo tenant+space+client do escopo", async () => {
    mocks.integrationFindFirst.mockResolvedValue(null);

    await listPostizChannelsForClient(otherTenant, lister());

    expect(mocks.integrationFindFirst).toHaveBeenCalledWith({
      where: {
        tenantId: "tenant-b",
        space: "marketing",
        clientId: "client-a",
        platform: "POSTIZ",
        deletedAt: null,
      },
    });
  });

  it("vínculo inexistente no tenant do escopo não enxerga canal nenhum", async () => {
    // Mesmo que exista um grupo POSTIZ para este clientId em outro tenant, o
    // findFirst escopado devolve null -> cai em LEGACY, sem canais.
    mocks.integrationFindFirst.mockResolvedValue(null);
    const provider = lister();

    const result = await listPostizChannelsForClient(otherTenant, provider);

    expect(result).toMatchObject({ provider: "LEGACY", channels: [] });
    expect(result.selections).toEqual({});
    expect(provider.listChannels).not.toHaveBeenCalled();
  });

  it("entitlement é verificado no tenant do escopo, não em qualquer tenant", async () => {
    mocks.integrationFindFirst.mockResolvedValue(mapping());

    await listPostizChannelsForClient(otherTenant, lister());

    expect(mocks.hasEntitlement).toHaveBeenCalledWith(
      "client-a",
      "social.publishing",
      "marketing",
      "tenant-b",
    );
  });
});
