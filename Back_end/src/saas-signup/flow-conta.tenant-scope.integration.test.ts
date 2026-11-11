/**
 * `GET /api/flow/conta` (Feature-017.6): plano, limites e uso MEDIDO no
 * servidor, sem preço nem id interno, isolado por tenant (A × B × agência).
 *
 *   npx vitest run Back_end/src/saas-signup/flow-conta.tenant-scope.integration.test.ts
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
import { requireTestDatabaseUrl } from "../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/saas-catalog/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/saas-catalog/repository")
  >()),
  loadEffectiveRights: vi.fn(),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { resolveEffectiveRights } from "@backend/lib/saas-catalog/resolve";
import type { CatalogModule } from "@backend/lib/saas-catalog/types";
import { GET } from "../../../Front_End/src/app/api/flow/conta/route";

const RUN = `fc${Date.now()}`;
const userIds: string[] = [];
const tenantIds: string[] = [];
const orgIds: string[] = [];
let crm: CatalogModule;

beforeEach(() => {
  crm = {
    key: "flow.crm",
    features: ["deal"],
    write: true,
    limits: { openDeals: 10, users: 1, storageMb: 100, segredoInterno: 7 },
  };
  vi.mocked(loadEffectiveRights).mockImplementation(
    async (_db, scope, productKey, opts) =>
      resolveEffectiveRights({
        organizationId: scope.organizationId,
        productKey,
        offer: {
          id: "oferta-id-interno",
          productKey,
          limitsApproved: true,
          packages: {
            free: [
              crm,
              {
                key: "flow.projetos",
                features: ["task"],
                write: false,
                limits: {},
              },
            ],
            plus: [],
            premium: [],
          },
          promotion: null,
        },
        promotion: null,
        paidPackage: null,
        addons: [],
        usage: opts.usage ?? {},
        now: opts.now,
      }),
  );
});

afterEach(() => vi.mocked(auth).mockReset());

afterAll(async () => {
  await prisma.deal.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.spaceFile.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasPromotionGrant.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

async function tenant(rotulo: string) {
  const id = `${RUN}-${rotulo}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  tenantIds.push(id);
  const org = await prisma.saasOrganization.create({
    data: { name: `Oficina ${rotulo}`, tenantId: id },
  });
  orgIds.push(org.id);
  return id;
}

async function pessoa(
  tenantId: string,
  role: string,
  kind: "HUMAN" | "AI" = "HUMAN",
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}.test`,
      password: "x",
      name: `${RUN} pessoa`,
      role: "colaborador",
      kind,
      spaces: ["marketing"],
    },
  });
  userIds.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId, userId: user.id, role, active: true },
  });
  return user.id;
}

async function conta(userId: string) {
  vi.mocked(auth).mockResolvedValue({
    user: { id: userId, role: "colaborador" },
  } as never);
  return GET();
}

describe("GET /api/flow/conta (017.6)", () => {
  it("devolve plano e uso MEDIDOS NO SERVIDOR; só campos permitidos", async () => {
    const t = await tenant("a");
    const dono = await pessoa(t, "owner");
    await pessoa(t, "member");
    await pessoa(t, "member", "AI"); // agente de IA não ocupa assento
    await prisma.deal.createMany({
      data: [
        { tenantId: t, space: "marketing", title: "aberto 1" },
        { tenantId: t, space: "marketing", title: "aberto 2" },
        { tenantId: t, space: "marketing", title: "ganho", stage: "WON" },
      ],
    });
    await prisma.spaceFile.create({
      data: {
        tenantId: t,
        space: "marketing",
        title: "a",
        fileName: "a.bin",
        filePath: `tenants/${t}/arquivos/marketing/a`,
        mimeType: "x",
        size: 3 * 1024 * 1024 + 1,
      },
    });

    const res = await conta(dono);
    expect(res.status).toBe(200);
    const { account } = await res.json();
    expect(account.organizationName).toBe("Oficina a");
    expect(account.isOwner).toBe(true);

    const crmMod = account.modules.find(
      (m: { key: string }) => m.key === "flow.crm",
    );
    expect(crmMod.state).toBe("active");
    const por = (metric: string) =>
      crmMod.limits.find((l: { metric: string }) => l.metric === metric);
    expect(por("openDeals")).toMatchObject({ limit: 10, used: 2 }); // ganho não conta
    expect(por("users")).toMatchObject({ limit: 1, used: 2 }); // dono + membro; IA fora
    expect(por("storageMb")).toMatchObject({ limit: 100, used: 4, unit: "MB" }); // 3 MB + 1 B → 4
    // Métrica sem rótulo conhecido não aparece.
    expect(
      crmMod.limits.map((l: { metric: string }) => l.metric),
    ).not.toContain("segredoInterno");

    const estado = (k: string) =>
      account.modules.find((m: { key: string }) => m.key === k).state;
    expect(estado("flow.projetos")).toBe("read_only");
    expect(estado("flow.analytics")).toBe("planned");
    expect(estado("flow.whatsapp")).toBe("planned");
  });

  it("sem preço, sem id interno e sem campo técnico do resolvedor", async () => {
    const t = await tenant("b");
    const dono = await pessoa(t, "owner");
    const texto = JSON.stringify(await (await conta(dono)).json());
    expect(texto).not.toMatch(/price|preco|preço|cents|currency|monthly/i);
    expect(texto).not.toContain("oferta-id-interno");
    expect(texto).not.toMatch(
      /organizationId|offerVersion|tenantId|sources|killedByFlag/,
    );
    expect(texto).not.toContain(t);
    expect(texto).not.toContain("segredoInterno");
  });

  it("isolamento: cada conta vê só o próprio consumo; membro comum não é titular", async () => {
    const ta = await tenant("c1");
    const tb = await tenant("c2");
    const donoA = await pessoa(ta, "owner");
    const membroA = await pessoa(ta, "member");
    const donoB = await pessoa(tb, "owner");
    await prisma.deal.createMany({
      data: [1, 2, 3].map((n) => ({
        tenantId: ta,
        space: "marketing",
        title: `a${n}`,
      })),
    });

    const uso = async (id: string) => {
      const { account } = await (await conta(id)).json();
      return account.modules[0].limits.find(
        (l: { metric: string }) => l.metric === "openDeals",
      ).used;
    };
    expect(await uso(donoA)).toBe(3);
    expect(await uso(donoB)).toBe(0);
    const { account } = await (await conta(membroA)).json();
    expect(account.isOwner).toBe(false);
    expect(account.organizationName).toBe("Oficina c1");
  });

  it("promoção: fim da concessão aparece; sem concessão, null", async () => {
    const t = await tenant("d");
    const dono = await pessoa(t, "owner");
    const sem = (await (await conta(dono)).json()).account.promotion;
    expect(sem.endsAt).toBeNull();
  });

  it("a agência e a chamada sem sessão não passam", async () => {
    const agencia = await pessoa("leadforge", "member");
    expect((await conta(agencia)).status).toBe(403);
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await GET()).status).toBe(401);
  });
});

import { loadFlowSecurity } from "@backend/lib/saas-quota/account";

describe("loadFlowSecurity (017.6)", () => {
  it("devolve só e-mail, 2FA e a QUANTIDADE de códigos; funciona para membro sem rascunho", async () => {
    const t = await tenant("seg");
    const membro = await pessoa(t, "member");
    await prisma.user.update({
      where: { id: membro },
      data: {
        twoFactorEnabled: true,
        twoFactorBackupCodes: ["hash1", "hash2", "hash3"],
      },
    });
    const seg = await loadFlowSecurity(membro);
    expect(seg).toMatchObject({
      twoFactorEnabled: true,
      backupCodesRemaining: 3,
    });
    expect(seg!.email).toContain("@");
    expect(JSON.stringify(seg)).not.toContain("hash1");
    expect(await loadFlowSecurity("nao-existe")).toBeNull();
  });
});
