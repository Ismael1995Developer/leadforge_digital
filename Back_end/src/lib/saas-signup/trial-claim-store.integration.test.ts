/**
 * Feature-076.3 — registro contra teste gratuito repetido na concessão.
 * Docs: docs/features/Feature-076-login-social.md, §7.4 e §7.7.
 *
 * Cobre: falha fechada (sem segredo válido ou sem backfill completo, nenhum
 * teste; compra e login seguem); gravação atômica com a concessão; alias
 * (`+tag`, pontos do Gmail, googlemail) e troca entre senha, Google e
 * Microsoft; concorrência; replay idempotente; rotação da chave entre
 * instâncias com configurações diferentes; registro vencido; "Adicionar
 * LegisPro"; ordem de publicação e backfill; limpeza diária; nada de dado
 * pessoal no banco nem no log. Produto `erp_juridico` próprio deste teste.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-signup/trial-claim-store.integration.test.ts --maxWorkers=1
 */

import { randomBytes } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const bridge = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock("@backend/lib/saas-legispro-bridge/after-provision", () => ({
  notifyLegisproAfterProvision: bridge.notify,
  syncLegisproForOrganization: vi.fn(),
}));
vi.mock("@backend/lib/automacoes/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/automacoes/repository")
  >()),
  triggerAutomationsByType: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/tracking/crmPurchase", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/tracking/crmPurchase")
  >()),
  sendMetaPurchaseForWonDeal: vi.fn().mockResolvedValue(undefined),
}));

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  insertModule,
  insertProduct,
  provisionFreeOrganization,
  publishOfferVersion,
} from "@backend/lib/saas-catalog/repository";
import { releaseSignupVersion } from "@backend/lib/saas-catalog/release";
import { ERP_OFFER_DRAFT_V1 } from "@backend/lib/saas-catalog/draft-catalog";
import {
  createTestMasterAdmin,
  enableLedgerCleanup,
} from "@backend/lib/saas-billing/ledger-test-support";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { backfillTrialClaims } from "../../../../scripts/backfill-trial-claims";
import {
  ADD_TRIAL_UNAVAILABLE_MESSAGE,
  addLegisproToOrganization,
} from "./add-product";
import { provisionIdempotencyKey, SIGNUP_PRODUCT_KEY } from "./key";
import { ensureOrganizationTenant } from "./organization-tenant";
import { completeFreeSignup } from "./provision";
import {
  emailTrialClaim,
  trialClaimKeyringFromEnv,
  type TrialClaimKeyring,
} from "./trial-claim";
import {
  LEGISPRO_TRIAL_ALREADY_USED_MESSAGE,
  TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
  TRIAL_TEMPORARILY_UNAVAILABLE_MESSAGE,
  purgeExpiredTrialClaims,
  resetTrialClaimWarningForTests,
  trialClaimGateForUser,
  type TrialClaimGate,
} from "./trial-claim-store";

requireTestDatabaseUrl();

const RUN = `t763${Date.now()}`;
const PREFIX = "t763";
const SECRET_V1 = "s".repeat(40);
const SECRET_V2 = "t".repeat(40);
const GOOGLE = "https://accounts.google.com";
const MS_TENANT =
  "https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0";
const ENV_KEYS = [
  "TRIAL_CLAIM_HMAC_SECRET",
  "TRIAL_CLAIM_HMAC_KEY_VERSION",
  "TRIAL_CLAIM_HMAC_SECRET_PREVIOUS",
] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

let productId = "";
let versionId = "";
let adminId = "";
const userIds: string[] = [];
const extraOrgIds: string[] = [];

type KeyMode = "off" | "invalid" | "v1" | "v2+v1" | "v2";

/** Configuração de uma "instância": as três variáveis do segredo. */
function envFor(mode: KeyMode): Record<string, string | undefined> {
  switch (mode) {
    case "off":
      return {};
    case "invalid":
      return { TRIAL_CLAIM_HMAC_SECRET: "curto-demais" };
    case "v1":
      return { TRIAL_CLAIM_HMAC_SECRET: SECRET_V1 };
    case "v2+v1":
      return {
        TRIAL_CLAIM_HMAC_SECRET: SECRET_V2,
        TRIAL_CLAIM_HMAC_KEY_VERSION: "2",
        TRIAL_CLAIM_HMAC_SECRET_PREVIOUS: SECRET_V1,
      };
    case "v2":
      return {
        TRIAL_CLAIM_HMAC_SECRET: SECRET_V2,
        TRIAL_CLAIM_HMAC_KEY_VERSION: "2",
      };
  }
}

/** Configura o processo (o caminho do cadastro lê `process.env`). */
function configure(mode: KeyMode) {
  const values = envFor(mode);
  for (const k of ENV_KEYS) {
    if (values[k] === undefined) delete process.env[k];
    else process.env[k] = values[k];
  }
}

/** Marcas do backfill completo (`SaasTrialClaimBackfill`) presentes. */
async function setMarkers(versions: number[]) {
  await prisma.saasTrialClaimBackfill.deleteMany({});
  for (const keyVersion of versions) {
    await prisma.saasTrialClaimBackfill.create({
      data: { keyVersion, candidates: 0 },
    });
  }
}

function keyring(mode: KeyMode): TrialClaimKeyring {
  return trialClaimKeyringFromEnv(envFor(mode))!;
}

function digestV1(email: string): string {
  return emailTrialClaim(keyring("v1"), email)!.write.digest;
}

function erpSnapshot(): Prisma.InputJsonValue {
  const { packages, promotion } = ERP_OFFER_DRAFT_V1;
  return JSON.parse(
    JSON.stringify({
      packages: {
        free: packages.free,
        plus: packages.plus,
        premium: packages.premium,
      },
      promotion: promotion
        ? { durationDays: promotion.durationDays, modules: promotion.modules }
        : null,
      pricing: {
        stage: "approved",
        currency: "BRL",
        packages: {
          free: { monthlyCents: 5990, yearlyCents: 65900 },
          plus: { monthlyCents: 18900, yearlyCents: 210000 },
          premium: { monthlyCents: 38900, yearlyCents: 445900 },
        },
      },
    }),
  );
}

async function purge() {
  if (!productId) return;
  const bindings = await prisma.saasOrganizationProduct.findMany({
    where: { productId },
    select: { organizationId: true },
  });
  const provisions = await prisma.saasProvision.findMany({
    where: { productId },
    select: { organizationId: true },
  });
  const organizationIds = [
    ...new Set([
      ...bindings.map((b) => b.organizationId),
      ...provisions.map((p) => p.organizationId),
      ...extraOrgIds,
    ]),
  ];
  const tenants = await prisma.saasOrganization.findMany({
    where: { id: { in: organizationIds }, tenantId: { not: null } },
    select: { tenantId: true },
  });
  const tenantIds = tenants.flatMap((t) => (t.tenantId ? [t.tenantId] : []));
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.deal.deleteMany({
      where: { saasOrganizationId: { in: organizationIds } },
    });
    await tx.saasTrialClaim.deleteMany({ where: { productId } });
    await tx.saasTrialPolicy.deleteMany({ where: { productId } });
    await tx.saasOfferRelease.deleteMany({ where: { productId } });
    await tx.saasProvision.deleteMany({ where: { productId } });
    await tx.saasGrantEvent.deleteMany({ where: { productId } });
    await tx.saasPackageAssignment.deleteMany({ where: { productId } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId } });
    if (organizationIds.length > 0) {
      await tx.saasOrganization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    if (tenantIds.length > 0) {
      await tx.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    }
    await tx.saasOfferVersion.deleteMany({ where: { productId } });
    await tx.saasModule.deleteMany({ where: { productId } });
    await tx.saasProduct.delete({ where: { id: productId } });
  });
}

type Identity = {
  provider: "google" | "microsoft";
  issuer: string;
  subject: string;
};

/** Conta confirmada com rascunho de teste do LegisPro (074.3). */
async function pessoaTeste(email: string, identity?: Identity) {
  const user = await prisma.user.create({
    data: {
      email,
      password: "x",
      name: "pessoa",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [],
      isMasterAdmin: false,
      emailVerifiedAt: new Date(),
      twoFactorEnabled: false,
      adultDeclaredAt: new Date(),
      ...(identity ? { hasPassword: false } : {}),
    },
  });
  userIds.push(user.id);
  if (identity) {
    await prisma.userIdentity.create({
      data: { userId: user.id, ...identity },
    });
  }
  await prisma.saasSignupDraft.create({
    data: {
      userId: user.id,
      organizationName: "Meu escritório",
      productKey: "erp_juridico",
      intent: "trial",
    },
  });
  return user;
}

/** Organização que já existe (do Flow), com titular e SEM o LegisPro. */
async function organizacaoExistente(email: string) {
  const user = await prisma.user.create({
    data: {
      email,
      password: "x",
      name: "Titular",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [],
      isMasterAdmin: false,
      emailVerifiedAt: new Date(),
      twoFactorEnabled: false,
    },
  });
  userIds.push(user.id);
  await prisma.saasSignupDraft.create({
    data: {
      userId: user.id,
      organizationName: `${RUN} existente`,
      productKey: "leadforge_flow",
      twoFactorDeferredAt: new Date(),
    },
  });
  const org = await prisma.saasOrganization.create({
    data: { name: `${RUN} existente` },
  });
  extraOrgIds.push(org.id);
  await prisma.saasProvision.create({
    data: {
      idempotencyKey: provisionIdempotencyKey(user.id, SIGNUP_PRODUCT_KEY),
      organizationId: org.id,
      productId,
      offerVersionId: versionId,
    },
  });
  await prisma.$transaction((tx) =>
    ensureOrganizationTenant(tx, { organizationId: org.id, userId: user.id }),
  );
  return { user, organizationId: org.id };
}

function testar(userId: string, now = new Date()) {
  return completeFreeSignup({ userId, action: "provision_trial", now });
}

/**
 * Uma "instância" com a configuração `mode` provisiona para `userId`: monta o
 * registro com as variáveis DELA (não as do processo) e concede na transação.
 */
async function instancia(mode: KeyMode, userId: string) {
  return saasTransaction(prisma, async (tx) => {
    const gate: TrialClaimGate = await trialClaimGateForUser(
      tx,
      userId,
      envFor(mode),
    );
    const granted = await provisionFreeOrganization(tx, {
      name: `${RUN} instância`,
      productKey: "erp_juridico",
      offerVersionId: versionId,
      idempotencyKey: `${RUN}-${mode}-${userId}`,
      now: new Date(),
      trialClaims: gate,
    });
    await ensureOrganizationTenant(tx, {
      organizationId: granted.organizationId,
      userId,
      productKey: "erp_juridico",
    });
    return granted;
  });
}

async function orgDe(userId: string): Promise<string | null> {
  const p = await prisma.saasProvision.findUnique({
    where: { idempotencyKey: provisionIdempotencyKey(userId, "erp_juridico") },
    select: { organizationId: true },
  });
  return p?.organizationId ?? null;
}

function claims() {
  return prisma.saasTrialClaim.findMany({
    where: { productId },
    orderBy: [{ createdAt: "asc" }, { keyVersion: "asc" }],
  });
}

async function grantsSnapshot() {
  return prisma.saasPromotionGrant.findMany({
    where: { productId },
    orderBy: { id: "asc" },
  });
}

const recusa = {
  status: 409,
  message: LEGISPRO_TRIAL_ALREADY_USED_MESSAGE,
};
const indisponivel = {
  status: 409,
  code: "TRIAL_UNAVAILABLE",
  message: TRIAL_TEMPORARILY_UNAVAILABLE_MESSAGE,
};

beforeAll(async () => {
  const existing = await prisma.saasProduct.findUnique({
    where: { key: "erp_juridico" },
  });
  if (existing && !existing.name.startsWith(PREFIX)) {
    throw new Error(
      "erp_juridico já existe fora deste teste. A suíte não publica essa linha.",
    );
  }
  if (existing) {
    productId = existing.id;
    await purge();
  }
  productId = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, {
      key: "erp_juridico",
      name: `${RUN} Legispro`,
    });
    for (const [key, name] of [
      ["jur.essencial", "Essencial"],
      ["jur.processos", "Processos"],
      ["jur.documentos", "Documentos"],
      ["jur.financeiro", "Financeiro"],
      ["jur.sij", "Publicações SIJ"],
    ] as const) {
      await insertModule(tx, { productId: product.id, key, name });
    }
    await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot: erpSnapshot(),
      now: new Date(),
    });
    return product.id;
  });
  versionId = (
    await prisma.saasOfferVersion.findFirstOrThrow({
      where: { productId, versionNumber: 1 },
    })
  ).id;
  adminId = await createTestMasterAdmin(prisma, `${RUN}-admin`);
  userIds.push(adminId);
  await prisma.$transaction((tx) =>
    releaseSignupVersion(tx, {
      productKey: "erp_juridico",
      offerVersionId: versionId,
      actorUserId: adminId,
      reason: "Liberação de teste da 076.3",
      confirmCommercial: true,
    }),
  );
  await prisma.saasTrialPolicy.create({
    data: {
      productId,
      enabled: true,
      durationDays: 7,
      actorUserId: "u-master",
      reason: "teste da 076.3",
    },
  });
  // Estado "pronto": segredo v1 e backfill v1 concluído. Os testes de
  // indisponibilidade e de publicação mudam isso e devolvem no fim.
  configure("v1");
  await setMarkers([1]);
});

afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await prisma.saasTrialClaimBackfill.deleteMany({});
  await purge();
  if (userIds.length > 0) {
    await prisma.saasSignupDraft.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});

describe("076.3 falha fechada: sem segredo válido ou sem backfill, nenhum teste", () => {
  it.each([
    ["sem segredo", "off" as const, [1]],
    ["segredo inválido", "invalid" as const, [1]],
    ["segredo sem backfill concluído", "v1" as const, [] as number[]],
  ])(
    "%s: teste indisponível (409 neutro), compra segue sem teste, Adicionar não grava",
    async (_, mode, markers) => {
      configure(mode);
      await setMarkers(markers);
      resetTrialClaimWarningForTests();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const tag = `${mode}${markers.length}`;
        const email = `${RUN}fechado-${tag}@empresa.example`;
        const grantsBefore = await grantsSnapshot();

        // 1) Teste do LegisPro: recusa neutra, nada criado, rascunho intacto.
        const user = await pessoaTeste(email);
        await expect(testar(user.id)).rejects.toMatchObject(indisponivel);
        expect(await orgDe(user.id)).toBeNull();
        const draft = await prisma.saasSignupDraft.findUniqueOrThrow({
          where: { userId: user.id },
        });
        expect(draft).toMatchObject({ intent: "trial", consumedAt: null });

        // 2) Compra do plano: segue, sem teste.
        const bought = await completeFreeSignup({
          userId: user.id,
          action: "provision_checkout",
          now: new Date(),
        });
        expect(bought).toMatchObject({
          kind: "provisioned",
          created: true,
          endsAt: null,
        });
        const org = (await orgDe(user.id))!;
        const ev = await prisma.saasGrantEvent.findFirstOrThrow({
          where: { organizationId: org, kind: "free_organization_provisioned" },
        });
        expect(ev.payload).toMatchObject({
          trial: false,
          trialSkipped: "unavailable",
        });

        // 3) Adicionar LegisPro: recusa neutra e nada gravado.
        const holder = await organizacaoExistente(
          `${RUN}fechado-add-${tag}@empresa.example`,
        );
        await expect(
          addLegisproToOrganization(holder.user.id),
        ).rejects.toMatchObject({
          status: 409,
          code: "TRIAL_UNAVAILABLE",
          message: ADD_TRIAL_UNAVAILABLE_MESSAGE,
        });
        expect(
          await prisma.saasOrganizationProduct.count({
            where: { organizationId: holder.organizationId, productId },
          }),
        ).toBe(0);

        // Nenhuma concessão nova nem alterada; nenhum registro gravado.
        expect(await grantsSnapshot()).toEqual(grantsBefore);
        expect(
          await prisma.saasTrialClaim.count({ where: { productId } }),
        ).toBe(0);

        // Aviso técnico sem dado pessoal.
        const logged = JSON.stringify(warn.mock.calls);
        expect(logged).toContain("trial_claim_unavailable");
        expect(logged).not.toContain(email);
        expect(logged).not.toContain(user.id);
      } finally {
        warn.mockRestore();
        configure("v1");
        await setMarkers([1]);
      }
    },
  );
});

describe("076.3 cadastro com senha", () => {
  const ANA = `${RUN}ana`;

  it("a concessão grava só o HMAC do e-mail canônico, na mesma transação", async () => {
    const user = await pessoaTeste(`${ANA}@gmail.com`);
    const now = new Date();
    const r = await testar(user.id, now);
    expect(r).toMatchObject({ kind: "provisioned", created: true });

    const rows = await claims();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "email",
      keyVersion: 1,
      digest: digestV1(`${ANA}@gmail.com`),
    });
    expect(rows[0]!.createdAt.toISOString()).toBe(now.toISOString());
    const grant = await prisma.saasPromotionGrant.findFirstOrThrow({
      where: { organizationId: (await orgDe(user.id))! },
    });
    expect(grant.startsAt.toISOString()).toBe(now.toISOString());
    const expected = new Date(now);
    expected.setUTCMonth(expected.getUTCMonth() + 24);
    expect(rows[0]!.expiresAt.toISOString()).toBe(expected.toISOString());
    expect(JSON.stringify(rows)).not.toMatch(/@|gmail|ana|empresa/i);
    const ev = await prisma.saasGrantEvent.findFirstOrThrow({
      where: {
        organizationId: grant.organizationId,
        kind: "promotion_granted",
      },
    });
    expect(ev.payload).toMatchObject({ trialClaim: "recorded" });
    expect(JSON.stringify(ev.payload)).not.toContain(rows[0]!.digest);
  });

  it("repetir o concluir da própria pessoa não é recusado pelo próprio registro", async () => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: `${ANA}@gmail.com` },
    });
    const again = await testar(user.id);
    expect(again).toMatchObject({ kind: "provisioned", created: false });
    expect(await claims()).toHaveLength(1);
  });

  it("o replay segue mesmo com o teste indisponível (nada novo é concedido)", async () => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: `${ANA}@gmail.com` },
    });
    await setMarkers([]);
    try {
      await expect(testar(user.id)).resolves.toMatchObject({
        created: false,
      });
    } finally {
      await setMarkers([1]);
    }
  });

  it.each([
    ["+tag", `${ANA}+outra@gmail.com`],
    ["pontos do Gmail", `${ANA.slice(0, 4)}.${ANA.slice(4)}@gmail.com`],
    ["googlemail e maiúsculas", `${ANA.toUpperCase()}@GoogleMail.com`],
  ])("alias (%s): 409 com o texto, nada criado", async (_, email) => {
    const grantsBefore = await prisma.saasPromotionGrant.count({
      where: { productId },
    });
    const user = await pessoaTeste(email);
    await expect(testar(user.id)).rejects.toMatchObject(recusa);
    expect(await orgDe(user.id)).toBeNull();
    expect(
      await prisma.saasPromotionGrant.count({ where: { productId } }),
    ).toBe(grantsBefore);
    const draft = await prisma.saasSignupDraft.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(draft.consumedAt).toBeNull();
    expect(await claims()).toHaveLength(1);
  });

  it("depois da recusa, assinar cria a organização sem teste (mesmo caminho do teste desligado)", async () => {
    const user = await pessoaTeste(`${ANA}+assinar@gmail.com`);
    await expect(testar(user.id)).rejects.toMatchObject(recusa);
    const bought = await completeFreeSignup({
      userId: user.id,
      action: "provision_checkout",
      now: new Date(),
    });
    expect(bought).toMatchObject({
      kind: "provisioned",
      created: true,
      endsAt: null,
    });
    const org = (await orgDe(user.id))!;
    expect(
      await prisma.saasPromotionGrant.count({ where: { organizationId: org } }),
    ).toBe(0);
    const ev = await prisma.saasGrantEvent.findFirstOrThrow({
      where: { organizationId: org, kind: "free_organization_provisioned" },
    });
    expect(ev.payload).toMatchObject({
      trial: false,
      trialSkipped: "already_used",
    });
    expect(await claims()).toHaveLength(1);
  });
});

describe("076.3 senha, Google e Microsoft", () => {
  const GOOGLE_SUB = `g-${RUN}`;

  it("a concessão grava o e-mail e cada identidade vinculada", async () => {
    const before = (await claims()).length;
    const user = await pessoaTeste(`${RUN}bia@empresa.example`, {
      provider: "google",
      issuer: GOOGLE,
      subject: GOOGLE_SUB,
    });
    await testar(user.id);
    const rows = await claims();
    expect(rows).toHaveLength(before + 2);
    expect(
      rows
        .slice(-2)
        .map((r) => r.kind)
        .sort(),
    ).toEqual(["email", "provider"]);
  });

  it("a mesma conta Google numa conta nova, com outro e-mail: recusada", async () => {
    const old = await prisma.user.findUniqueOrThrow({
      where: { email: `${RUN}bia@empresa.example` },
    });
    // Desvincula da conta antiga (como na 076.6) e vincula na nova.
    await prisma.userIdentity.deleteMany({ where: { userId: old.id } });
    const user = await pessoaTeste(`${RUN}outra-bia@novo.example`, {
      provider: "google",
      issuer: GOOGLE,
      subject: GOOGLE_SUB,
    });
    await expect(testar(user.id)).rejects.toMatchObject(recusa);
    expect(await orgDe(user.id)).toBeNull();
  });

  it("Microsoft com o e-mail (alias) de quem já usou com senha: recusada", async () => {
    const user = await pessoaTeste(`${RUN}bia+ms@empresa.example`, {
      provider: "microsoft",
      issuer: MS_TENANT,
      subject: `ms-${RUN}`,
    });
    await expect(testar(user.id)).rejects.toMatchObject(recusa);
  });

  it("outra pessoa, outro e-mail e outra identidade: recebe o teste", async () => {
    const user = await pessoaTeste(`${RUN}caio@empresa.example`, {
      provider: "microsoft",
      issuer: MS_TENANT,
      subject: `ms-caio-${RUN}`,
    });
    await expect(testar(user.id)).resolves.toMatchObject({ created: true });
  });

  it("conta configurada sem nenhuma chave válida: falha fechada", async () => {
    const user = await pessoaTeste(`${RUN}sem-forma@empresa.example`);
    await prisma.user.update({
      where: { id: user.id },
      data: { email: `+${RUN}@empresa.example` },
    });
    await expect(trialClaimGateForUser(prisma, user.id)).rejects.toThrow(
      "conta sem chave válida",
    );
    await expect(testar(user.id)).rejects.toThrow();
    expect(await orgDe(user.id)).toBeNull();
  });
});

describe("076.3 concorrência", () => {
  it("6 cadastros simultâneos da mesma pessoa (aliases): um teste e um registro", async () => {
    const base = `${RUN}corrida`;
    const users = await Promise.all(
      [0, 1, 2, 3, 4, 5].map((i) => pessoaTeste(`${base}+${i}@gmail.com`)),
    );
    const before = (await claims()).length;
    const results = await Promise.allSettled(users.map((u) => testar(u.id)));
    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter(
      (r) =>
        r.status === "rejected" &&
        (r.reason as { status?: number }).status === 409 &&
        (r.reason as Error).message === LEGISPRO_TRIAL_ALREADY_USED_MESSAGE,
    );
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(5);
    const orgs = (await Promise.all(users.map((u) => orgDe(u.id)))).filter(
      Boolean,
    );
    expect(orgs).toHaveLength(1);
    expect(
      await prisma.saasPromotionGrant.count({
        where: { organizationId: { in: orgs as string[] } },
      }),
    ).toBe(1);
    expect(await claims()).toHaveLength(before + 1);
  });
});

describe("076.3 rotação da chave entre instâncias", () => {
  async function promotionOf(organizationId: string) {
    return prisma.saasPromotionGrant.count({ where: { organizationId } });
  }

  it("instância nova (v2 + anterior v1) grava as duas versões; a antiga (só v1) enxerga", async () => {
    const email = `${RUN}rotx@empresa.example`;
    const x = await pessoaTeste(email);
    const a = await instancia("v2+v1", x.id);
    expect(a.trialSkipped).toBeNull();
    expect(await promotionOf(a.organizationId)).toBe(1);
    const v2 = emailTrialClaim(keyring("v2+v1"), email)!.write.digest;
    const versions = (
      await prisma.saasTrialClaim.findMany({
        where: { productId, digest: { in: [digestV1(email), v2] } },
        select: { keyVersion: true },
        orderBy: { keyVersion: "asc" },
      })
    ).map((c) => c.keyVersion);
    expect(versions).toEqual([1, 2]);

    const alias = await pessoaTeste(`${RUN}rotx+b@empresa.example`);
    const b = await instancia("v1", alias.id);
    expect(b.trialSkipped).toBe("already_used");
    expect(await promotionOf(b.organizationId)).toBe(0);
  });

  it("instância antiga (só v1) grava; a nova (v2 + anterior v1) enxerga", async () => {
    const y = await pessoaTeste(`${RUN}roty@empresa.example`);
    const a = await instancia("v1", y.id);
    expect(a.trialSkipped).toBeNull();
    const alias = await pessoaTeste(`${RUN}roty+b@empresa.example`);
    const b = await instancia("v2+v1", alias.id);
    expect(b.trialSkipped).toBe("already_used");
  });

  it("as duas instâncias ao mesmo tempo, mesma pessoa: um teste só (5 rodadas)", async () => {
    for (let i = 0; i < 5; i++) {
      const p = await pessoaTeste(`${RUN}rotz${i}@empresa.example`);
      const q = await pessoaTeste(`${RUN}rotz${i}+b@empresa.example`);
      const [a, b] = await Promise.all([
        instancia("v1", p.id),
        instancia("v2+v1", q.id),
      ]);
      const granted = [a, b].filter((r) => r.trialSkipped === null);
      expect(granted).toHaveLength(1);
      expect(
        (await promotionOf(a.organizationId)) +
          (await promotionOf(b.organizationId)),
      ).toBe(1);
    }
  });

  it("instância só com a v2 (sem a anterior) e sem backfill da v2: indisponível, sem duplicidade", async () => {
    const alias = await pessoaTeste(`${RUN}roty+c@empresa.example`);
    const c = await instancia("v2", alias.id);
    expect(c.trialSkipped).toBe("unavailable");
    expect(await promotionOf(c.organizationId)).toBe(0);
  });

  it("pelo cadastro: v2 + anterior reconhece v1 e grava as duas versões", async () => {
    configure("v2+v1");
    try {
      const alias = await pessoaTeste(`${RUN}ana+rot@gmail.com`);
      await expect(testar(alias.id)).rejects.toMatchObject(recusa);
      const email = `${RUN}rot3@empresa.example`;
      const fresh = await pessoaTeste(email);
      await testar(fresh.id);
      const v2 = emailTrialClaim(keyring("v2+v1"), email)!.write.digest;
      const rows = await prisma.saasTrialClaim.findMany({
        where: { productId, digest: { in: [digestV1(email), v2] } },
      });
      expect(rows.map((r) => r.keyVersion).sort()).toEqual([1, 2]);
    } finally {
      configure("v1");
    }
  });
});

describe("076.3 validade", () => {
  it("registro vencido não bloqueia e é substituído por um novo", async () => {
    const email = `${RUN}vencido@empresa.example`;
    const now = new Date();
    const created = new Date(now);
    created.setUTCMonth(created.getUTCMonth() - 25);
    const expired = new Date(now);
    expired.setUTCMonth(expired.getUTCMonth() - 1);
    await prisma.saasTrialClaim.create({
      data: {
        productId,
        kind: "email",
        keyVersion: 1,
        digest: digestV1(email),
        createdAt: created,
        expiresAt: expired,
      },
    });
    const user = await pessoaTeste(email);
    await expect(testar(user.id, now)).resolves.toMatchObject({
      created: true,
    });
    const rows = await prisma.saasTrialClaim.findMany({
      where: { productId, digest: digestV1(email) },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.expiresAt.getTime()).toBeGreaterThan(now.getTime());
  });

  it("limpeza diária apaga só os vencidos e é idempotente", async () => {
    const now = new Date();
    const old = new Date(now);
    old.setUTCMonth(old.getUTCMonth() - 30);
    const past = new Date(now.getTime() - 1000);
    const dead = await prisma.saasTrialClaim.create({
      data: {
        productId,
        kind: "provider",
        keyVersion: 1,
        digest: randomBytes(32).toString("hex"),
        createdAt: old,
        expiresAt: past,
      },
    });
    const alive = (await claims()).filter((c) => c.expiresAt > now);
    const first = await purgeExpiredTrialClaims(prisma, now);
    expect(first.removidos).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.saasTrialClaim.findUnique({ where: { id: dead.id } }),
    ).toBeNull();
    expect(
      (await claims())
        .filter((c) => c.expiresAt > now)
        .map((c) => c.id)
        .sort(),
    ).toEqual(alive.map((c) => c.id).sort());
    expect(await purgeExpiredTrialClaims(prisma, now)).toEqual({
      removidos: 0,
    });
  });
});

describe("076.3 Adicionar LegisPro", () => {
  it("titular que já usou o teste recebe o produto sem teste e a resposta diz isso", async () => {
    const { user, organizationId } = await organizacaoExistente(
      `${RUN}ana+flow@gmail.com`,
    );
    const before = (await claims()).length;
    const r = await addLegisproToOrganization(user.id);
    expect(r).toEqual({
      created: true,
      organizationId,
      trialAlreadyUsed: true,
    });
    expect(
      await prisma.saasOrganizationProduct.count({
        where: { organizationId, productId },
      }),
    ).toBe(1);
    expect(
      await prisma.saasPromotionGrant.count({ where: { organizationId } }),
    ).toBe(0);
    expect(await claims()).toHaveLength(before);
  });

  it("titular novo recebe o teste e o registro é gravado", async () => {
    const { user, organizationId } = await organizacaoExistente(
      `${RUN}novo-titular@empresa.example`,
    );
    const before = (await claims()).length;
    const r = await addLegisproToOrganization(user.id);
    expect(r).toEqual({
      created: true,
      organizationId,
      trialAlreadyUsed: false,
    });
    expect(
      await prisma.saasPromotionGrant.count({ where: { organizationId } }),
    ).toBe(1);
    expect(await claims()).toHaveLength(before + 1);
  });
});

describe("076.3 ordem segura de publicação e backfill", () => {
  it("antes do backfill nenhum teste; depois, a concessão antiga é enxergada; concessões intactas", async () => {
    // 0) Concessões feitas pela versão anterior à 076.3: sem registro.
    for (const label of ["legado1", "legado2"]) {
      const u = await pessoaTeste(`${RUN}${label}@empresa.example`);
      await saasTransaction(prisma, async (tx) => {
        const g = await provisionFreeOrganization(tx, {
          name: `${RUN} ${label}`,
          productKey: "erp_juridico",
          offerVersionId: versionId,
          idempotencyKey: provisionIdempotencyKey(u.id, "erp_juridico"),
          now: new Date(),
          trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
        });
        await ensureOrganizationTenant(tx, {
          organizationId: g.organizationId,
          userId: u.id,
          productKey: "erp_juridico",
        });
      });
    }

    // 1) Segredo configurado e 076.3 publicada, backfill ainda não rodou:
    //    teste indisponível para todos (inclusive o alias do legado).
    await setMarkers([]);
    const waiting = await pessoaTeste(`${RUN}legado2+antes@empresa.example`);
    await expect(testar(waiting.id)).rejects.toMatchObject(indisponivel);
    expect(await orgDe(waiting.id)).toBeNull();

    // 2) Backfill: report (só lê), apply completo (grava e marca), de novo.
    const claimIdsBefore = new Set(
      (await prisma.saasTrialClaim.findMany({ select: { id: true } })).map(
        (c) => c.id,
      ),
    );
    try {
      const report = await backfillTrialClaims(prisma, keyring("v1"), {
        apply: false,
      });
      expect(report.pendentes).toBeGreaterThanOrEqual(2);
      expect(report.concluido).toBe(false);

      const grantsBefore = await grantsSnapshot();
      const applied = await backfillTrialClaims(prisma, keyring("v1"), {
        apply: true,
      });
      expect(applied).toMatchObject({ pendentes: 0, concluido: true });
      expect(await grantsSnapshot()).toEqual(grantsBefore);

      const again = await backfillTrialClaims(prisma, keyring("v1"), {
        apply: true,
      });
      expect(again).toMatchObject({
        gravados: 0,
        pendentes: 0,
        concluido: true,
      });

      // 3) Liberado: aliases dos legados são recusados (inclusive quem ficou
      //    esperando no passo 1); pessoa nova recebe o teste.
      const after = await pessoaTeste(`${RUN}legado1+depois@empresa.example`);
      await expect(testar(after.id)).rejects.toMatchObject(recusa);
      await expect(testar(waiting.id)).rejects.toMatchObject(recusa);
      const fresh = await pessoaTeste(`${RUN}depois-novo@empresa.example`);
      await expect(testar(fresh.id)).resolves.toMatchObject({ created: true });
    } finally {
      await setMarkers([1]);
      // A execução completa pode ter gravado registros de OUTROS produtos
      // (sobras de outras suítes): saem, para não travar a limpeza delas.
      const extra = (
        await prisma.saasTrialClaim.findMany({
          where: { productId: { not: productId } },
          select: { id: true },
        })
      )
        .map((c) => c.id)
        .filter((id) => !claimIdsBefore.has(id));
      if (extra.length) {
        await prisma.saasTrialClaim.deleteMany({
          where: { id: { in: extra } },
        });
      }
    }
  });
});
