/**
 * Ponte → LegisPro: a contratação confirmada vai junto do `access`, só com
 * acesso ativo e pagamento confirmado, e nunca derruba o sync. Banco, direitos
 * e trilha são dublês.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const loadProductAccess = vi.fn<(...args: unknown[]) => Promise<string>>(
  async () => "active",
);
vi.mock("../saas-billing/access", () => ({
  loadProductAccess: (...args: unknown[]) => loadProductAccess(...args),
}));
vi.mock("../saas-notifications/events", () => ({
  notifyLegisproSync: vi.fn(async () => {}),
}));
vi.mock("@backend/lib/comercial/eventos", () => ({
  logCommercialEvent: vi.fn(async () => {}),
}));
vi.mock("@backend/lib/saas-catalog/repository", () => ({
  loadEffectiveRights: vi.fn(async () => ({
    offerVersionId: "v1",
    packageCode: "plus",
  })),
}));
vi.mock("./modules", () => ({
  legisproModulesFromRights: () => ["processos", "sij"],
  SIJ_CATALOG_KEY: "jur.sij",
  offerKnowsModule: () => true,
  legacySijApplies: () => false,
  promotionBlocksPaidProviders: () => false,
  withoutPromotionPaidProviders: (r: unknown) => r,
  legisproLimitsFromRights: () => ({ djenOabs: 1 }),
  legisproCommercialMode: () => "normal",
}));
vi.mock("@backend/lib/saas-catalog/scope", () => ({
  AuthorizedOrganizationScope: { fromLoadedRow: () => ({}) },
}));
vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    saasOrganization: {
      findUnique: vi.fn(async () => ({
        id: "org-1",
        name: "Escritório Teste",
        tenantId: "org-tenant",
        products: [{ id: "p1" }],
      })),
    },
    tenantMembership: {
      findFirst: vi.fn(async () => ({
        user: { name: "Titular", email: "titular@exemplo.test" },
      })),
    },
    saasOfferVersion: { findUnique: vi.fn(async () => null) },
    saasProductUsageSnapshot: { upsert: vi.fn(async () => ({})) },
  },
}));

const { syncOrganizationToLegispro } = await import("./sync");

const NOW = new Date("2026-11-16T12:00:00.000Z");
const HIRING = {
  id: "sub_0001",
  confirmedAt: "2026-03-01T12:00:00.000Z",
  packageCode: "plus",
};
// A revisão (trava e numeração) tem teste próprio em revision.test.ts.
const revisions = {
  withRevision: async (
    _org: string,
    clock: () => Date,
    compute: (tx: unknown, now: Date) => Promise<{ value: unknown }>,
  ) => {
    const now = clock();
    const tx = {
      saasOfferVersion: { findUnique: async () => null },
      saasGrantEvent: { findFirst: async () => null },
    };
    return { revisionAt: now, value: (await compute(tx, now)).value };
  },
} as never;
const ok = { kind: "ok" as const, ownerCreated: false, ownerEmailSent: null };

function run(
  loadHiring: (id: string) => Promise<typeof HIRING | null>,
): Promise<{ payload: Record<string, unknown>; outcome: { kind: string } }> {
  const push = vi.fn<(...args: unknown[]) => Promise<typeof ok>>(
    async () => ok,
  );
  return syncOrganizationToLegispro("org-1", {
    config: { baseUrl: "https://legispro.test", secret: "s".repeat(40) },
    now: NOW,
    revisions,
    push: push as never,
    pullFacts: (async () => ({ kind: "unreachable" })) as never,
    welcomePlan: (async () => null) as never,
    loadHiring,
  }).then((outcome) => ({
    outcome,
    payload: push.mock.calls[0][2] as Record<string, unknown>,
  }));
}

beforeEach(() => {
  loadProductAccess.mockReset();
  loadProductAccess.mockResolvedValue("active");
});

describe("ponte → LegisPro: contratação confirmada", () => {
  it("acesso ativo com pagamento confirmado manda o hiring, sem valores", async () => {
    const { payload, outcome } = await run(async () => HIRING);
    expect(outcome.kind).toBe("synced");
    expect(payload.access).toBe("active");
    expect(payload.hiring).toEqual(HIRING);
    // A contratação e a revisão do estado viajam no mesmo envio.
    expect(payload.syncedAt).toBe(NOW.toISOString());
    expect(payload.commercialMode).toBe("normal");
    expect(JSON.stringify(payload.hiring)).not.toMatch(
      /amount|price|valor|cents|cycle|coupon/i,
    );
  });

  it("o mesmo estado reenviado produz o mesmo hiring (idempotente)", async () => {
    const a = await run(async () => HIRING);
    const b = await run(async () => HIRING);
    expect(a.payload.hiring).toEqual(b.payload.hiring);
  });

  it("sem pagamento confirmado (teste, isenção, pendente): sem hiring", async () => {
    const { payload } = await run(async () => null);
    expect(payload).not.toHaveProperty("hiring");
    expect(payload.access).toBe("active");
  });

  it("acesso bloqueado (aguardando pagamento ou reembolso): sem hiring e a leitura nem é feita", async () => {
    for (const blocked of ["awaiting_payment", "suspended_refund"]) {
      loadProductAccess.mockResolvedValue(blocked);
      const loader = vi.fn(async () => HIRING);
      const { payload } = await run(loader);
      expect(payload.access).toBe(blocked);
      expect(payload).not.toHaveProperty("hiring");
      expect(loader).not.toHaveBeenCalled();
    }
  });

  it("acesso não calculado: sem access e sem hiring (nada muda no LegisPro)", async () => {
    loadProductAccess.mockRejectedValue(new Error("indisponível"));
    const { payload } = await run(async () => HIRING);
    expect(payload).not.toHaveProperty("access");
    expect(payload).not.toHaveProperty("hiring");
  });

  it("falha ao ler a contratação não derruba o sync nem manda hiring", async () => {
    const { payload, outcome } = await run(async () => {
      throw new Error("banco indisponível");
    });
    expect(outcome.kind).toBe("synced");
    expect(payload).not.toHaveProperty("hiring");
  });
});
