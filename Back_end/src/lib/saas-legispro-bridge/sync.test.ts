/**
 * Feature-035 — o resultado da ponte do LegisPro vira aviso à equipe:
 * escritório criado com acesso enviado → "provisioned"; criado sem e-mail ou
 * falha → "failed". Ressincronizar um escritório que já existe não avisa.
 * Banco, direitos e trilha são dublês; o aviso é observado pelo spy.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const upsertSnapshot = vi.fn<(args: unknown) => Promise<object>>(
  async () => ({}),
);
const notifyLegisproSync = vi.fn<
  (db: unknown, input: unknown) => Promise<void>
>(async () => {});
vi.mock("../saas-notifications/events", () => ({
  notifyLegisproSync: (db: unknown, input: unknown) =>
    notifyLegisproSync(db, input),
}));
vi.mock("@backend/lib/comercial/eventos", () => ({
  logCommercialEvent: vi.fn(async () => {}),
}));
vi.mock("@backend/lib/saas-catalog/repository", () => ({
  loadEffectiveRights: vi.fn(async () => ({})),
}));
vi.mock("./modules", () => ({
  legisproModulesFromRights: () => ["base"],
  // Feature-043: compatibilidade do SIJ fica fora deste teste (sij-por-plano.test).
  SIJ_CATALOG_KEY: "jur.sij",
  offerKnowsModule: () => true,
  legacySijApplies: () => false,
  promotionBlocksPaidProviders: () => false,
  withoutPromotionPaidProviders: (r: unknown) => r,
  djenOabsFromRights: () => 1,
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
    // Feature-043: a ponte lê a versão para saber se ela conhece o SIJ.
    saasOfferVersion: { findUnique: vi.fn(async () => null) },
    saasProductUsageSnapshot: { upsert: (a: unknown) => upsertSnapshot(a) },
  },
}));

const { syncOrganizationToLegispro } = await import("./sync");

const NOW = new Date("2026-11-16T12:00:00.000Z");
const config = { url: "https://legispro.test", secret: "s".repeat(40) };
// A5.6: a numeração da revisão tem teste próprio (revision.test.ts).
// Feature-074.3d: concessão e pagamentos da organização (fim do teste).
const trialState: { endsAt: Date | null; paidCharges: number } = {
  endsAt: null,
  paidCharges: 0,
};
const fakeTx = {
  saasOfferVersion: { findUnique: async () => null },
  saasGrantEvent: { findFirst: async () => null },
  saasPromotionGrant: {
    findFirst: async () =>
      trialState.endsAt ? { endsAt: trialState.endsAt } : null,
  },
  saasCharge: { count: async () => trialState.paidCharges },
  saasSubscription: { count: async () => 0 },
};
const fakeRevisions = {
  withRevision: async (
    _org: string,
    clock: () => Date,
    compute: (tx: unknown, now: Date) => Promise<{ value: unknown }>,
  ) => {
    const now = clock();
    const { value } = await compute(fakeTx, now);
    return { revisionAt: now, value };
  },
} as never;
const noFacts = vi.fn(async () => ({ kind: "unreachable" as const }));
const run = (push: unknown, pullFacts: unknown = noFacts) =>
  syncOrganizationToLegispro("org-1", {
    config: config as never,
    now: NOW,
    push: push as never,
    pullFacts: pullFacts as never,
    revisions: fakeRevisions,
  });

beforeEach(() => {
  notifyLegisproSync.mockClear();
  trialState.endsAt = null;
  trialState.paidCharges = 0;
});

describe("ponte do LegisPro → aviso à equipe (Feature-035)", () => {
  it("escritório criado e acesso enviado: provisioned, e devolve o envio", async () => {
    const out = await run(async () => ({
      kind: "ok",
      ownerCreated: true,
      ownerEmailSent: true,
    }));
    expect(out).toEqual({
      kind: "synced",
      ownerCreated: true,
      ownerEmailSent: true,
    });
    expect(notifyLegisproSync).toHaveBeenCalledWith(expect.anything(), {
      organizationId: "org-1",
      outcome: "provisioned",
      now: NOW,
    });
  });

  it("escritório criado sem o e-mail de acesso: email_not_sent", async () => {
    await run(async () => ({
      kind: "ok",
      ownerCreated: true,
      ownerEmailSent: false,
    }));
    expect(notifyLegisproSync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "email_not_sent" }),
    );
  });

  it("ressincronizar escritório que já existe não avisa", async () => {
    await run(async () => ({
      kind: "ok",
      ownerCreated: false,
      ownerEmailSent: null,
    }));
    expect(notifyLegisproSync).not.toHaveBeenCalled();
  });

  it("falha da ponte: failed", async () => {
    const out = await run(async () => ({ kind: "unreachable" }));
    expect(out).toEqual({ kind: "failed", reason: "unreachable" });
    expect(notifyLegisproSync).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "failed" }),
    );
  });
});

describe("boas-vindas com plano e oferta (Feature-037)", () => {
  it("manda o plano calculado no LeadForge junto do provision", async () => {
    const plan = {
      label: "Basic",
      upgrade: {
        title: "Conheça o plano Plus",
        priceLabel: "R$ 119,90/mês, a partir da próxima renovação.",
        highlights: ["Usuários: até 5"],
        url: "https://leadforgedigital.com.br/conta/plano?produto=erp_juridico&plano=plus&ciclo=monthly",
        cta: "Quero o Plus",
      },
    };
    const push = vi.fn(async () => ({
      kind: "ok" as const,
      ownerCreated: true,
      ownerEmailSent: true,
    }));
    await syncOrganizationToLegispro("org-1", {
      revisions: fakeRevisions,
      config: config as never,
      now: NOW,
      push: push as never,
      welcomePlan: async () => plan,
    });
    const payload = (
      push.mock.calls[0] as unknown as [unknown, string, { plan: unknown }]
    )[2];
    expect(payload.plan).toEqual(plan);
  });

  it("sem plano (falha ou sem oferta), o provision segue igual", async () => {
    const push = vi.fn(async () => ({
      kind: "ok" as const,
      ownerCreated: false,
      ownerEmailSent: null,
    }));
    const out = await syncOrganizationToLegispro("org-1", {
      revisions: fakeRevisions,
      config: config as never,
      now: NOW,
      push: push as never,
      welcomePlan: async () => null,
    });
    expect(out.kind).toBe("synced");
    const payload = (
      push.mock.calls[0] as unknown as [unknown, string, { plan: unknown }]
    )[2];
    expect(payload.plan).toBeNull();
  });
});

describe("ponte do LegisPro × maioridade (Feature-049)", () => {
  it("titular que declarou aqui vai com o momento e a versão, sem a data de nascimento", async () => {
    const { prisma } = await import("@backend/lib/prisma");
    vi.mocked(prisma.tenantMembership.findFirst).mockResolvedValueOnce({
      user: {
        name: "Titular",
        email: "titular@exemplo.test",
        adultDeclaredAt: new Date("2026-11-20T10:00:00.000Z"),
        adultDeclarationVersion: "2026-11",
        birthDate: new Date("1990-05-07T00:00:00.000Z"),
      },
    } as never);
    const push = vi.fn(async () => ({
      kind: "ok" as const,
      ownerCreated: false,
      ownerEmailSent: null,
    }));
    await run(push);
    const payload = (push.mock.calls[0] as unknown[])[2] as {
      owner: Record<string, unknown>;
    };
    expect(payload.owner).toEqual({
      name: "Titular",
      email: "titular@exemplo.test",
      adultDeclaredAt: "2026-11-20T10:00:00.000Z",
      adultDeclarationVersion: "2026-11",
      // Feature-074.5: só o booleano, nunca a data.
      birthDateKnown: true,
    });
    expect(JSON.stringify(payload)).not.toContain("1990");
  });

  it("A5.6: o envio leva o instante do cálculo (syncedAt) para o LegisPro ordenar envios", async () => {
    const push = vi.fn(async () => ({
      kind: "ok" as const,
      ownerCreated: false,
      ownerEmailSent: null,
    }));
    await run(push);
    const payload = (push.mock.calls[0] as unknown[])[2] as {
      syncedAt?: string;
    };
    expect(payload.syncedAt).toBe(NOW.toISOString());
  });

  it("titular sem declaração vai só com nome e e-mail", async () => {
    const push = vi.fn(async () => ({
      kind: "ok" as const,
      ownerCreated: false,
      ownerEmailSent: null,
    }));
    await run(push);
    const payload = (push.mock.calls[0] as unknown[])[2] as {
      owner: Record<string, unknown>;
    };
    expect(payload.owner).toEqual({
      name: "Titular",
      email: "titular@exemplo.test",
      birthDateKnown: false,
    });
  });
});

describe("ponte do LegisPro × fim do teste (Feature-074.3d)", () => {
  const okPush = () =>
    vi.fn(async () => ({
      kind: "ok" as const,
      ownerCreated: false,
      ownerEmailSent: null,
    }));
  const sent = (push: ReturnType<typeof okPush>) =>
    ((push.mock.calls[0] as unknown[])[2] as { trialEndsAt?: unknown })
      .trialEndsAt;

  it("teste concedido e nunca pago: envia o fim gravado na concessão", async () => {
    trialState.endsAt = new Date("2026-12-23T13:00:00.000Z");
    const push = okPush();
    await run(push);
    expect(sent(push)).toBe("2026-12-23T13:00:00.000Z");
  });

  it("depois do primeiro pagamento: envia null (o LegisPro apaga o aviso)", async () => {
    trialState.endsAt = new Date("2026-12-23T13:00:00.000Z");
    trialState.paidCharges = 1;
    const push = okPush();
    await run(push);
    expect(sent(push)).toBeNull();
  });

  it("sem concessão: envia null", async () => {
    const push = okPush();
    await run(push);
    expect(sent(push)).toBeNull();
  });
});

describe("fatos de uso do LegisPro (Feature-052.1)", () => {
  const okPush = () =>
    vi.fn(async () => ({
      kind: "ok" as const,
      ownerCreated: false,
      ownerEmailSent: null,
    }));
  const facts = {
    members: 1,
    lastLoginAt: null,
    clients: 0,
    processes: 0,
    importsCompleted: 0,
    oabConfigured: false,
    officeContactFilled: false,
    ageDays: 1,
  };

  beforeEach(() => upsertSnapshot.mockClear());

  it("grava a foto dos fatos depois de sincronizar", async () => {
    const pull = vi.fn(async () => ({ kind: "ok" as const, facts }));
    const out = await run(okPush(), pull);
    expect(out.kind).toBe("synced");
    expect(upsertSnapshot).toHaveBeenCalledTimes(1);
    const arg = upsertSnapshot.mock.calls[0]![0] as {
      create: { organizationId: string; productKey: string };
    };
    expect(arg.create).toMatchObject({
      organizationId: "org-1",
      productKey: "erp_juridico",
    });
  });

  it("LegisPro antigo ou fora do ar não derruba o sync nem grava nada", async () => {
    for (const pull of [
      vi.fn(async () => ({ kind: "rejected" as const, status: 404 })),
      vi.fn(async () => ({ kind: "unreachable" as const })),
      vi.fn(async () => {
        throw new Error("boom");
      }),
    ]) {
      const out = await run(okPush(), pull);
      expect(out.kind).toBe("synced");
    }
    expect(upsertSnapshot).not.toHaveBeenCalled();
  });
});
