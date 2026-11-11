/**
 * `withQuota` (Feature-017.3a) contra o Postgres de teste, e a trava B3.
 *
 * O direito efetivo vem do resolvedor PURO do catálogo (o mesmo da produção),
 * com uma oferta montada aqui — os produtos `leadforge_flow`/`erp_juridico` do
 * banco pertencem a outras suítes. A contagem, o lock e a gravação são reais.
 */
import { randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/saas-catalog/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/saas-catalog/repository")
  >()),
  loadEffectiveRights: vi.fn(),
}));

import { prisma } from "@backend/lib/prisma";
import { PlanLimitError } from "@backend/lib/api-errors";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { resolveEffectiveRights } from "@backend/lib/saas-catalog/resolve";
import type { CatalogModule } from "@backend/lib/saas-catalog/types";
import { runInTenantScope } from "@backend/lib/tenant/scope-store";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import { DEAL_CREATED_AUTOMATION_TYPE } from "@backend/lib/automacoes/types";
import { notifyDealAutomation } from "@backend/lib/crm/repository";
import { assertPlanAllows, withQuota } from "./with-quota";

const RUN = `wq${Date.now()}`;
const tenants: string[] = [];
const orgs: string[] = [];
const modoOriginal = process.env.SAAS_ENTITLEMENTS_MODE;

/** Teto e escrita do CRM da oferta usada pelo resolvedor nesta suíte. */
let crm: CatalogModule = {
  key: "flow.crm",
  features: ["deal"],
  write: true,
  limits: { openDeals: 2 },
};

beforeEach(() => {
  vi.mocked(loadEffectiveRights).mockReset();
  vi.mocked(loadEffectiveRights).mockImplementation(
    async (_db, scope, productKey, opts) =>
      resolveEffectiveRights({
        organizationId: scope.organizationId,
        productKey,
        offer: {
          id: "oferta-de-teste",
          productKey,
          limitsApproved: true,
          packages: { free: [crm], plus: [crm], premium: [crm] },
          promotion: null,
        },
        promotion: null,
        paidPackage: null,
        addons: [],
        usage: {},
        now: opts.now,
      }),
  );
  crm = {
    key: "flow.crm",
    features: ["deal"],
    write: true,
    limits: { openDeals: 2 },
  };
});

afterEach(() => {
  if (modoOriginal === undefined) delete process.env.SAAS_ENTITLEMENTS_MODE;
  else process.env.SAAS_ENTITLEMENTS_MODE = modoOriginal;
  vi.restoreAllMocks();
});

afterAll(async () => {
  for (const org of orgs) {
    await prisma.commercialFlowEvent.deleteMany({
      where: {
        type: "saas.entitlement_shadow",
        metadata: { path: ["organizationId"], equals: org },
      },
    });
  }
  await prisma.deal.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
});

/** Tenant SaaS com organização vinculada (017.2). */
async function tenantSaas(comOrganizacao = true) {
  const tenantId = `${RUN}-${randomUUID().slice(0, 8)}`;
  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, name: "Tenant de teste" },
  });
  tenants.push(tenantId);
  if (comOrganizacao) {
    const org = await prisma.saasOrganization.create({
      data: { name: `${RUN} org`, tenantId },
    });
    orgs.push(org.id);
  }
  return tenantId;
}

const escopo = (tenantId: string) => ({
  userId: `u-${tenantId}`,
  tenantId,
  space: "marketing" as const,
});

/** Cria um negócio aberto pelo `withQuota`, como a rota da 017.3c fará. */
function criarNegocio(tenantId: string) {
  return withQuota({
    operation: "crm.deal.create",
    measure: (tx, s) =>
      tx.deal.count({
        where: {
          tenantId: s.tenantId,
          deletedAt: null,
          stage: { notIn: ["WON", "LOST"] },
        },
      }),
    write: (tx) =>
      tx.deal.create({
        data: { tenantId, space: "marketing", title: `${RUN} negócio` },
      }),
  });
}

const abertos = (tenantId: string) =>
  prisma.deal.count({ where: { tenantId, deletedAt: null } });

describe("withQuota — agência", () => {
  it("sem escopo de tenant SaaS grava e nunca consulta o direito SaaS", async () => {
    const tenantId = `${RUN}-ag-${randomUUID().slice(0, 6)}`;
    tenants.push(tenantId);
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    for (let i = 0; i < 4; i++) await criarNegocio(tenantId);
    expect(await abertos(tenantId)).toBe(4);
    expect(loadEffectiveRights).not.toHaveBeenCalled();
  });
});

describe("withQuota — tenant SaaS", () => {
  it("shadow (padrão): passa do teto, grava e registra só o que seria negado", async () => {
    delete process.env.SAAS_ENTITLEMENTS_MODE;
    const tenantId = await tenantSaas();
    await runInTenantScope(escopo(tenantId), async () => {
      for (let i = 0; i < 3; i++) await criarNegocio(tenantId);
    });
    expect(await abertos(tenantId)).toBe(3);
    const org = orgs.at(-1)!;
    const sombra = await prisma.commercialFlowEvent.findMany({
      where: {
        type: "saas.entitlement_shadow",
        metadata: { path: ["organizationId"], equals: org },
      },
    });
    expect(sombra).toHaveLength(1);
    expect(sombra[0]!.metadata).toMatchObject({
      operation: "crm.deal.create",
      outcome: "deny",
      reason: "quota_exceeded",
      limit: 2,
      used: 2,
    });
    // Só campos permitidos: nada de título, nome ou e-mail.
    expect(JSON.stringify(sombra[0]!.metadata)).not.toContain("negócio");
  });

  it("enforce: no teto devolve 409 PLAN_LIMIT e não grava", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    const tenantId = await tenantSaas();
    await runInTenantScope(escopo(tenantId), async () => {
      await criarNegocio(tenantId);
      await criarNegocio(tenantId);
      const erro = await criarNegocio(tenantId).catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(PlanLimitError);
      expect(erro).toMatchObject({ status: 409, code: "PLAN_LIMIT" });
    });
    expect(await abertos(tenantId)).toBe(2);
  });

  it("enforce: corrida no teto (3 ao mesmo tempo, teto 1) deixa passar só um", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    crm = { ...crm, limits: { openDeals: 1 } };
    const tenantId = await tenantSaas();
    const resultados = await runInTenantScope(escopo(tenantId), () =>
      Promise.allSettled([
        criarNegocio(tenantId),
        criarNegocio(tenantId),
        criarNegocio(tenantId),
      ]),
    );
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const recusas = resultados.filter((r) => r.status === "rejected");
    expect(recusas).toHaveLength(2);
    for (const r of recusas) {
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(
        PlanLimitError,
      );
    }
    expect(await abertos(tenantId)).toBe(1);
  });

  it("enforce: teto exato passa, teto + 1 não; 5 ao mesmo tempo no teto 2 deixam passar só dois", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    crm = { ...crm, limits: { openDeals: 2 } };
    const tenantId = await tenantSaas();
    const resultados = await runInTenantScope(escopo(tenantId), () =>
      Promise.allSettled(
        Array.from({ length: 5 }, () => criarNegocio(tenantId)),
      ),
    );
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    for (const r of resultados.filter((x) => x.status === "rejected")) {
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(
        PlanLimitError,
      );
    }
    expect(await abertos(tenantId)).toBe(2);
  });

  it("enforce: downgrade abaixo do uso não apaga nada; só bloqueia criar até voltar a caber", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    crm = { ...crm, limits: { openDeals: 3 } };
    const tenantId = await tenantSaas();
    await runInTenantScope(escopo(tenantId), async () => {
      for (let i = 0; i < 3; i += 1) await criarNegocio(tenantId);
    });
    // O plano cai para 1 negócio aberto: os 3 existentes continuam.
    crm = { ...crm, limits: { openDeals: 1 } };
    await runInTenantScope(escopo(tenantId), async () => {
      await expect(criarNegocio(tenantId)).rejects.toMatchObject({
        status: 409,
        code: "PLAN_LIMIT",
      });
    });
    expect(await abertos(tenantId)).toBe(3);
    // Voltando a caber (teto novo acima do uso), cria de novo.
    crm = { ...crm, limits: { openDeals: 4 } };
    await runInTenantScope(escopo(tenantId), () => criarNegocio(tenantId));
    expect(await abertos(tenantId)).toBe(4);
  });

  it("enforce: módulo só leitura devolve 409 PLAN_READ_ONLY", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    crm = { ...crm, write: false };
    const tenantId = await tenantSaas();
    await runInTenantScope(escopo(tenantId), async () => {
      await expect(criarNegocio(tenantId)).rejects.toMatchObject({
        status: 409,
        code: "PLAN_READ_ONLY",
      });
    });
    expect(await abertos(tenantId)).toBe(0);
  });

  it("enforce: tenant sem organização vinculada falha fechado (403) e não grava", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    const tenantId = await tenantSaas(false);
    await runInTenantScope(escopo(tenantId), async () => {
      await expect(criarNegocio(tenantId)).rejects.toMatchObject({
        status: 403,
      });
    });
    expect(await abertos(tenantId)).toBe(0);
    expect(loadEffectiveRights).not.toHaveBeenCalled();
  });

  it("off: grava sem calcular nada", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "off";
    const tenantId = await tenantSaas();
    await runInTenantScope(escopo(tenantId), async () => {
      for (let i = 0; i < 3; i++) await criarNegocio(tenantId);
    });
    expect(await abertos(tenantId)).toBe(3);
    expect(loadEffectiveRights).not.toHaveBeenCalled();
  });
});

describe("B3 — dado SaaS nunca aciona automação da agência", () => {
  it("triggerAutomationsByType não procura nem dispara sob escopo de tenant SaaS", async () => {
    const tenantId = await tenantSaas();
    const busca = vi.spyOn(prisma.automation, "findMany").mockResolvedValue([]);
    const disparadas = await runInTenantScope(escopo(tenantId), () =>
      triggerAutomationsByType("marketing", DEAL_CREATED_AUTOMATION_TYPE, {
        dealId: "x",
      }),
    );
    expect(disparadas).toBe(0);
    expect(busca).not.toHaveBeenCalled();
  });

  it("notifyDealAutomation recusa negócio de tenant SaaS mesmo fora de requisição (cron)", async () => {
    const tenantId = await tenantSaas();
    const saas = await prisma.deal.create({
      data: { tenantId, space: "marketing", title: `${RUN} saas` },
    });
    const comumTenant = `${RUN}-comum-${randomUUID().slice(0, 6)}`;
    tenants.push(comumTenant);
    const comum = await prisma.deal.create({
      data: {
        tenantId: comumTenant,
        space: "marketing",
        title: `${RUN} comum`,
      },
    });
    // Sem automação cadastrada: o controle não chega a disparar webhook.
    const busca = vi.spyOn(prisma.automation, "findMany").mockResolvedValue([]);

    await notifyDealAutomation("marketing", DEAL_CREATED_AUTOMATION_TYPE, {
      id: saas.id,
      title: saas.title,
    });
    expect(busca).not.toHaveBeenCalled();

    await notifyDealAutomation("marketing", DEAL_CREATED_AUTOMATION_TYPE, {
      id: comum.id,
      title: comum.title,
    });
    expect(busca).toHaveBeenCalledTimes(1);
  });
});

describe("assertPlanAllows — operação sem métrica (017.3c-1)", () => {
  it("agência: não consulta o direito", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    await expect(
      assertPlanAllows("crm.pipeline.create"),
    ).resolves.toBeUndefined();
    expect(loadEffectiveRights).not.toHaveBeenCalled();
  });

  it("enforce: módulo só leitura bloqueia criar e editar, mas deixa excluir (D42)", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    crm = { ...crm, write: false };
    const tenantId = await tenantSaas();
    await runInTenantScope(escopo(tenantId), async () => {
      await expect(
        assertPlanAllows("crm.pipeline.create"),
      ).rejects.toMatchObject({
        status: 409,
        code: "PLAN_READ_ONLY",
      });
      await expect(
        assertPlanAllows("crm.pipeline.update"),
      ).rejects.toMatchObject({
        code: "PLAN_READ_ONLY",
      });
      await expect(
        assertPlanAllows("crm.pipeline.delete"),
      ).resolves.toBeUndefined();
    });
  });

  it("shadow: não bloqueia e registra na trilha do próprio tenant", async () => {
    delete process.env.SAAS_ENTITLEMENTS_MODE;
    crm = { ...crm, write: false };
    const tenantId = await tenantSaas();
    await runInTenantScope(escopo(tenantId), () =>
      assertPlanAllows("crm.pipeline.create"),
    );
    const sombra = await prisma.commercialFlowEvent.findMany({
      where: { type: "saas.entitlement_shadow", tenantId },
    });
    expect(sombra).toHaveLength(1);
    expect(sombra[0]!.metadata).toMatchObject({
      operation: "crm.pipeline.create",
      outcome: "read_only",
    });
  });

  it("operação com métrica é recusada: precisa da contagem do withQuota", async () => {
    const tenantId = await tenantSaas();
    await runInTenantScope(escopo(tenantId), async () => {
      await expect(assertPlanAllows("crm.deal.create")).rejects.toThrow(
        /withQuota/,
      );
    });
  });
});
