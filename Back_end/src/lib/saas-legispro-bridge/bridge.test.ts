import { describe, expect, it, vi } from "vitest";
import {
  provisionLegisproTenant,
  readBridgeConfig,
  type BridgeConfig,
} from "./client";
import { legisproModulesFromRights } from "./modules";

const resolved = (
  moduleKey: string,
  access: "operate" | "read_export" = "operate",
  killedByFlag = false,
) => ({ moduleKey, access, killedByFlag }) as never;

describe("legisproModulesFromRights", () => {
  it("mapeia os módulos jur.* e sempre inclui o essencial", () => {
    expect(
      legisproModulesFromRights({
        modules: [resolved("jur.processos"), resolved("jur.financeiro")],
      }),
    ).toEqual(["essencial", "honorarios", "processos"]);
    expect(legisproModulesFromRights({ modules: [] })).toEqual(["essencial"]);
  });

  it("módulo só em leitura/exportação ou desligado por flag não é liberado", () => {
    expect(
      legisproModulesFromRights({
        modules: [
          resolved("jur.documentos", "read_export"),
          resolved("jur.processos", "operate", true),
          resolved("jur.financeiro"),
        ],
      }),
    ).toEqual(["essencial", "honorarios"]);
  });

  it("ignora módulos de outro produto ou desconhecidos", () => {
    expect(
      legisproModulesFromRights({
        modules: [resolved("flow.crm"), resolved("jur.novo")],
      }),
    ).toEqual(["essencial"]);
  });
});

describe("readBridgeConfig", () => {
  it("sem URL ou sem segredo a ponte fica inerte", () => {
    expect(readBridgeConfig({} as never)).toBeNull();
    expect(
      readBridgeConfig({ LEGISPRO_BRIDGE_URL: "https://x.com" } as never),
    ).toBeNull();
    expect(
      readBridgeConfig({ LEGISPRO_PLATFORM_SECRET: "s" } as never),
    ).toBeNull();
  });

  it("recusa URL sem http(s) e remove a barra final", () => {
    expect(
      readBridgeConfig({
        LEGISPRO_BRIDGE_URL: "ftp://x",
        LEGISPRO_PLATFORM_SECRET: "s",
      } as never),
    ).toBeNull();
    expect(
      readBridgeConfig({
        LEGISPRO_BRIDGE_URL: "https://app.exemplo.com/",
        LEGISPRO_PLATFORM_SECRET: " s ",
      } as never),
    ).toEqual({ baseUrl: "https://app.exemplo.com", secret: "s" });
  });
});

describe("provisionLegisproTenant", () => {
  const config: BridgeConfig = {
    baseUrl: "https://app.exemplo.com",
    secret: "seg",
  };
  const payload = {
    name: "Escritório",
    modules: ["processos"],
    owner: { name: "Ana", email: "ana@exemplo.com" },
  };

  it("envia o segredo no header e o slug codificado", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, ownerCreated: true, ownerEmailSent: true }),
        {
          status: 200,
        },
      ),
    );
    const r = await provisionLegisproTenant(
      config,
      "org-abc",
      payload,
      fetchMock,
    );
    expect(r).toEqual({ kind: "ok", ownerCreated: true, ownerEmailSent: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      "https://app.exemplo.com/api/platform/tenants/org-abc/provision",
    );
    expect((init as RequestInit).headers).toMatchObject({
      "x-platform-secret": "seg",
    });
  });

  it("rejeição do Legispro vira resultado, não exceção", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ ok: false, error: "OWNER_EMAIL_CONFLICT" }),
        {
          status: 409,
        },
      ),
    );
    expect(
      await provisionLegisproTenant(config, "org-abc", payload, fetchMock),
    ).toEqual({
      kind: "rejected",
      status: 409,
      error: "OWNER_EMAIL_CONFLICT",
    });
  });

  it("rede fora do ar vira unreachable", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    expect(
      await provisionLegisproTenant(config, "org-abc", payload, fetchMock),
    ).toEqual({
      kind: "unreachable",
    });
  });
});

import { resetBridgeWarningForTests, warnBridgeInertOnce } from "./client";

describe("ponte inerte avisa uma vez (033.D1)", () => {
  it("sem as variáveis avisa e não repete; com elas não avisa; sem expor valor", () => {
    resetBridgeWarningForTests();
    const logs: string[] = [];
    const log = (m: string) => logs.push(m);
    expect(warnBridgeInertOnce({}, log)).toBe(true);
    expect(warnBridgeInertOnce({}, log)).toBe(false);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("LEGISPRO_BRIDGE_URL");
    resetBridgeWarningForTests();
    expect(
      warnBridgeInertOnce(
        {
          LEGISPRO_BRIDGE_URL: "https://x.test",
          LEGISPRO_PLATFORM_SECRET: "s",
        },
        log,
      ),
    ).toBe(false);
    expect(logs).toHaveLength(1);
  });
});
