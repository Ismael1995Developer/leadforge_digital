/**
 * Registry de canais — sem banco (Prisma mockado).
 *
 * `getProviderForAccount`: adaptador a partir de uma conta já carregada —
 * recusa conta desativada, provedor de outro canal e Telegram (ainda sem
 * adaptador).
 *
 * `getWhatsAppProvider`: a resolução do WhatsApp continua exatamente a de
 * antes do núcleo neutro (fallback para o gateway com o próprio espaço, Cloud
 * API quando a conta pede, filtro sempre por tenant + espaço + WHATSAPP).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceUnavailableError } from "@backend/lib/api-errors";

const findFirst = vi.fn();
vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    channelAccount: { findFirst: (...a: unknown[]) => findFirst(...a) },
  },
}));
const getCurrentTenantId = vi.fn();
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: () => getCurrentTenantId(),
}));

const { getProviderForAccount, getWhatsAppProvider } = await import(
  "./registry"
);
const { WhatsAppGatewayProvider } = await import(
  "./providers/whatsapp-gateway"
);
const { WhatsAppCloudApiProvider } = await import(
  "./providers/whatsapp-cloud-api"
);

beforeEach(() => {
  findFirst.mockReset();
  getCurrentTenantId.mockReset();
});

describe("getProviderForAccount", () => {
  it("conta WHATSAPP_GATEWAY ativa → adaptador do gateway com o externalId da conta", () => {
    const provider = getProviderForAccount({
      channel: "WHATSAPP",
      provider: "WHATSAPP_GATEWAY",
      externalId: "marketing",
      active: true,
    });
    expect(provider).toBeInstanceOf(WhatsAppGatewayProvider);
    expect(provider.provider).toBe("WHATSAPP_GATEWAY");
    expect(provider.accountExternalId).toBe("marketing");
  });

  it("conta WHATSAPP_CLOUD_API ativa → adaptador da Cloud API", () => {
    const provider = getProviderForAccount({
      channel: "WHATSAPP",
      provider: "WHATSAPP_CLOUD_API",
      externalId: "phone-number-id",
      active: true,
    });
    expect(provider).toBeInstanceOf(WhatsAppCloudApiProvider);
    expect(provider.accountExternalId).toBe("phone-number-id");
  });

  it("bot de avisos não envia atendimento", () => {
    expect(() =>
      getProviderForAccount({
        channel: "TELEGRAM",
        provider: "TELEGRAM_BOT_API",
        externalId: "123456789",
        active: true,
      }),
    ).toThrow(ServiceUnavailableError);
  });

  it("conta TELEGRAM_MTPROTO usa o adaptador da conta conectada", () => {
    const provider = getProviderForAccount({
      channel: "TELEGRAM",
      provider: "TELEGRAM_MTPROTO",
      externalId: "marketing",
      active: true,
    });
    expect(provider.provider).toBe("TELEGRAM_MTPROTO");
    expect(provider.accountExternalId).toBe("marketing");
  });

  it("conta desativada é recusada, qualquer que seja o provedor", () => {
    expect(() =>
      getProviderForAccount({
        channel: "WHATSAPP",
        provider: "WHATSAPP_GATEWAY",
        externalId: "marketing",
        active: false,
      }),
    ).toThrow(/desativado/);
  });

  it.each([
    ["TELEGRAM", "WHATSAPP_GATEWAY"],
    ["TELEGRAM", "WHATSAPP_CLOUD_API"],
    ["WHATSAPP", "TELEGRAM_BOT_API"],
    ["WHATSAPP", "TELEGRAM_MTPROTO"],
  ] as const)(
    "canal %s com provedor %s é inconsistente: nunca sai pelo transporte de outro canal",
    (channel, provider) => {
      expect(() =>
        getProviderForAccount({
          channel,
          provider,
          externalId: "x",
          active: true,
        }),
      ).toThrow(/inconsistente/);
    },
  );
});

describe("getWhatsAppProvider — resolução inalterada", () => {
  it("sem ChannelAccount: gateway legado com o próprio espaço (fallback do rollout)", async () => {
    findFirst.mockResolvedValue(null);
    const provider = await getWhatsAppProvider("solar", "tenant-a");
    expect(provider).toBeInstanceOf(WhatsAppGatewayProvider);
    expect(provider.accountExternalId).toBe("solar");
  });

  it("conta WHATSAPP_GATEWAY: gateway com o externalId da conta", async () => {
    findFirst.mockResolvedValue({
      provider: "WHATSAPP_GATEWAY",
      externalId: "marketing",
    });
    const provider = await getWhatsAppProvider("marketing", "tenant-a");
    expect(provider).toBeInstanceOf(WhatsAppGatewayProvider);
    expect(provider.accountExternalId).toBe("marketing");
  });

  it("conta WHATSAPP_CLOUD_API: Cloud API com o phone-number-id", async () => {
    findFirst.mockResolvedValue({
      provider: "WHATSAPP_CLOUD_API",
      externalId: "pnid-1",
    });
    const provider = await getWhatsAppProvider("marketing", "tenant-a");
    expect(provider).toBeInstanceOf(WhatsAppCloudApiProvider);
    expect(provider.accountExternalId).toBe("pnid-1");
  });

  it("filtra por tenant + espaço + canal WHATSAPP + ativa (conta TELEGRAM nunca entra)", async () => {
    findFirst.mockResolvedValue(null);
    await getWhatsAppProvider("myfamily", "tenant-b");
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: "tenant-b",
        space: "myfamily",
        channel: "WHATSAPP",
        active: true,
      },
      orderBy: { createdAt: "asc" },
      select: { provider: true, externalId: true },
    });
    expect(getCurrentTenantId).not.toHaveBeenCalled();
  });

  it("sem tenant explícito usa o tenant da sessão (não o deduz do espaço)", async () => {
    getCurrentTenantId.mockResolvedValue("tenant-sessao");
    findFirst.mockResolvedValue(null);
    await getWhatsAppProvider("solar");
    expect(findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { tenantId: "tenant-sessao", space: "solar" },
    });
  });
});
