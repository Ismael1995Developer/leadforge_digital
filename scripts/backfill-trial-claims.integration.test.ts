/**
 * Feature-076.2/076.3 — backfill do registro de teste, Postgres real.
 *
 * Riscos cobertos: registro duplicado, concessão alterada, e-mail gravado em
 * claro, contagem que não fecha e execução repetida ou simultânea.
 *
 * Como rodar: TEST_DATABASE_URL _test/_ci com as migrations aplicadas;
 * `npx vitest run scripts/backfill-trial-claims`.
 */

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import {
  emailTrialClaim,
  trialClaimKeyringFromEnv,
  type TrialClaimKeyring,
} from "@backend/lib/saas-signup/trial-claim";
import { requireTestDatabaseUrl } from "../test/guard-database";
import { backfillTrialClaims } from "./backfill-trial-claims";

const RUN = `bf076-${randomUUID().slice(0, 8)}`;
const keyring = trialClaimKeyringFromEnv({
  TRIAL_CLAIM_HMAC_SECRET: "s".repeat(40),
}) as TrialClaimKeyring;

const NOW = new Date("2026-12-18T12:00:00Z");
const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

let productId = "";
let offerVersionId = "";
const orgIds: string[] = [];
const tenantIds: string[] = [];
const userIds: string[] = [];

/** Organização com tenant, titular(es) e concessão de teste numa data. */
async function grantFor(
  label: string,
  opts: {
    owners?: { email: string; active?: boolean }[];
    members?: string[];
    tenant?: boolean;
    grantedAt: Date;
  },
) {
  let tenantId: string | null = null;
  if (opts.tenant !== false) {
    tenantId = `${RUN}-${label}`;
    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, name: label },
    });
    tenantIds.push(tenantId);
    const people = [
      ...(opts.owners ?? []).map((o) => ({ ...o, role: "owner" })),
      ...(opts.members ?? []).map((email) => ({
        email,
        role: "member",
        active: true,
      })),
    ];
    for (const p of people) {
      const u = await prisma.user.create({
        data: { email: p.email, password: "$2a$10$ficticio", name: label },
      });
      userIds.push(u.id);
      await prisma.tenantMembership.create({
        data: {
          tenantId,
          userId: u.id,
          role: p.role,
          active: p.active ?? true,
        },
      });
    }
  }
  const org = await prisma.saasOrganization.create({
    data: { name: `${RUN} ${label}`, tenantId },
  });
  orgIds.push(org.id);
  await prisma.saasOrganizationProduct.create({
    data: { organizationId: org.id, productId, offerVersionId },
  });
  await prisma.saasPromotionGrant.create({
    data: {
      organizationId: org.id,
      productId,
      offerVersionId,
      startsAt: opts.grantedAt,
      endsAt: new Date(opts.grantedAt.getTime() + 7 * 86_400_000),
      createdAt: opts.grantedAt,
    },
  });
  return org.id;
}

const digestOf = (email: string) =>
  emailTrialClaim(keyring, email)!.write.digest;

// Todos os e-mails levam o RUN: `User.email` é único no banco inteiro.
const G1 = `${RUN}.pessoa@gmail.com`;
// Mesma caixa do G1 para o Gmail: ponto, +tag, maiúsculas e googlemail.
const G1_ALIAS = `${RUN}pessoa+outra@GoogleMail.com`;
const E2 = `${RUN}-dono2@exemplo.test`;
const E3 = `${RUN}-dono3@exemplo.test`;
const E_OLD = `${RUN}-antigo@exemplo.test`;
const E_INATIVO = `${RUN}-saiu@exemplo.test`;

beforeAll(async () => {
  requireTestDatabaseUrl();
  const product = await prisma.saasProduct.create({
    data: { key: `${RUN}-produto`, name: `${RUN} produto` },
  });
  productId = product.id;
  const ov = await prisma.saasOfferVersion.create({
    data: { productId, versionNumber: 1, limitsApproved: true, snapshot: {} },
  });
  offerVersionId = ov.id;

  await grantFor("a", {
    owners: [{ email: G1 }],
    grantedAt: day("2026-06-01"),
  });
  // Mesmo e-mail canônico em outra organização, depois: vira o MESMO registro.
  await grantFor("b", {
    owners: [{ email: G1_ALIAS }],
    grantedAt: day("2026-09-01"),
  });
  // Titular + membro: só o titular conta.
  await grantFor("c", {
    owners: [{ email: E2 }],
    members: [`${RUN}-membro@exemplo.test`],
    grantedAt: day("2026-10-01"),
  });
  // Dois titulares (um que saiu): os dois contam.
  await grantFor("d", {
    owners: [{ email: E3 }, { email: E_INATIVO, active: false }],
    grantedAt: day("2026-11-01"),
  });
  await grantFor("sem-tenant", { tenant: false, grantedAt: day("2026-11-10") });
  await grantFor("sem-titular", {
    members: [`${RUN}-so-membro@exemplo.test`],
    grantedAt: day("2026-11-11"),
  });
  // Mais de 24 meses antes de NOW: não gera registro.
  await grantFor("vencida", {
    owners: [{ email: E_OLD }],
    grantedAt: day("2024-11-01"),
  });
});

afterAll(async () => {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
    await tx.saasTrialClaim.deleteMany({ where: { productId } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId } });
    await tx.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
    await tx.saasOfferVersion.deleteMany({ where: { productId } });
    await tx.saasProduct.deleteMany({ where: { id: productId } });
  });
  await prisma.tenantMembership.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

async function grantsSnapshot() {
  return prisma.saasPromotionGrant.findMany({
    where: { productId },
    orderBy: { id: "asc" },
  });
}

describe("backfill do SaasTrialClaim — Feature-076.2", () => {
  it("report: conta tudo e não grava nada", async () => {
    const r = await backfillTrialClaims(prisma, keyring, {
      apply: false,
      now: NOW,
      productId,
    });
    expect(r).toEqual({
      concessoes: 7,
      semTitular: 2,
      emailInvalido: 0,
      vencidas: 1,
      // G1 (a e b juntos), E2, E3 e E_INATIVO.
      candidatos: 4,
      jaExistiam: 0,
      gravados: 0,
      // Antes do apply: os 4 ainda faltam (a 076.3 não os enxergaria).
      pendentes: 4,
      totalAntes: 0,
      totalDepois: 0,
      // Sem marca do backfill completo: teste grátis indisponível (076.3).
      concluido: false,
    });
    expect(await prisma.saasTrialClaim.count({ where: { productId } })).toBe(0);
  });

  it("apply: grava só HMAC, com a data da 1ª concessão e validade de 24 meses", async () => {
    const before = await grantsSnapshot();
    const r = await backfillTrialClaims(prisma, keyring, {
      apply: true,
      now: NOW,
      productId,
    });
    expect(r).toMatchObject({
      candidatos: 4,
      gravados: 4,
      pendentes: 0,
      totalAntes: 0,
      totalDepois: 4,
    });

    const rows = await prisma.saasTrialClaim.findMany({
      where: { productId },
      orderBy: { createdAt: "asc" },
    });
    expect(rows.map((x) => x.digest).sort()).toEqual(
      [G1, E2, E3, E_INATIVO].map(digestOf).sort(),
    );
    const g1 = rows.find((x) => x.digest === digestOf(G1))!;
    expect(g1.createdAt.toISOString()).toBe("2026-06-01T12:00:00.000Z");
    expect(g1.expiresAt.toISOString()).toBe("2028-06-01T12:00:00.000Z");
    expect(rows.every((x) => x.kind === "email" && x.keyVersion === 1)).toBe(
      true,
    );
    // Nenhum pedaço de e-mail na tabela.
    expect(JSON.stringify(rows)).not.toMatch(/@|exemplo|gmail/);
    // Concessões intactas.
    expect(await grantsSnapshot()).toEqual(before);
    // Membro comum e titular da concessão vencida não entram.
    expect(rows.map((x) => x.digest)).not.toContain(digestOf(E_OLD));
  });

  it("rodar de novo não grava nem altera nada (idempotente)", async () => {
    const before = await prisma.saasTrialClaim.findMany({
      where: { productId },
      orderBy: { id: "asc" },
    });
    const r = await backfillTrialClaims(prisma, keyring, {
      apply: true,
      now: NOW,
      productId,
    });
    expect(r).toMatchObject({
      candidatos: 4,
      jaExistiam: 4,
      gravados: 0,
      pendentes: 0,
      totalAntes: 4,
      totalDepois: 4,
    });
    expect(
      await prisma.saasTrialClaim.findMany({
        where: { productId },
        orderBy: { id: "asc" },
      }),
    ).toEqual(before);
  });

  it("duas execuções simultâneas não duplicam nem falham", async () => {
    await prisma.saasTrialClaim.deleteMany({ where: { productId } });
    const [a, b] = await Promise.all([
      backfillTrialClaims(prisma, keyring, {
        apply: true,
        now: NOW,
        productId,
      }),
      backfillTrialClaims(prisma, keyring, {
        apply: true,
        now: NOW,
        productId,
      }),
    ]);
    expect(a.gravados + b.gravados).toBe(4);
    expect(await prisma.saasTrialClaim.count({ where: { productId } })).toBe(4);
  });

  it("com outro segredo os digests mudam (sem o segredo não há como conferir)", async () => {
    const other = trialClaimKeyringFromEnv({
      TRIAL_CLAIM_HMAC_SECRET: "o".repeat(40),
    }) as TrialClaimKeyring;
    const r = await backfillTrialClaims(prisma, other, {
      apply: false,
      now: NOW,
      productId,
    });
    expect(r).toMatchObject({ candidatos: 4, jaExistiam: 0 });
  });

  it("076.3 rotação: com v2 e a anterior v1, os registros v1 contam e nada é copiado", async () => {
    const rotated = trialClaimKeyringFromEnv({
      TRIAL_CLAIM_HMAC_SECRET: "o".repeat(40),
      TRIAL_CLAIM_HMAC_KEY_VERSION: "2",
      TRIAL_CLAIM_HMAC_SECRET_PREVIOUS: "s".repeat(40),
    }) as TrialClaimKeyring;
    const r = await backfillTrialClaims(prisma, rotated, {
      apply: true,
      now: NOW,
      productId,
    });
    expect(r).toMatchObject({
      candidatos: 4,
      jaExistiam: 4,
      gravados: 0,
      pendentes: 0,
    });
    expect(
      await prisma.saasTrialClaim.count({
        where: { productId, keyVersion: 2 },
      }),
    ).toBe(0);
  });

  const rotated = () =>
    trialClaimKeyringFromEnv({
      TRIAL_CLAIM_HMAC_SECRET: "o".repeat(40),
      TRIAL_CLAIM_HMAC_KEY_VERSION: "2",
      TRIAL_CLAIM_HMAC_SECRET_PREVIOUS: "s".repeat(40),
    }) as TrialClaimKeyring;

  it("076.3 rotação: o que falta é gravado nas DUAS versões (instâncias antigas e novas enxergam)", async () => {
    await prisma.saasTrialClaim.deleteMany({
      where: { productId, digest: digestOf(E3) },
    });
    const r = await backfillTrialClaims(prisma, rotated(), {
      apply: true,
      now: NOW,
      productId,
    });
    expect(r).toMatchObject({ jaExistiam: 3, gravados: 2, pendentes: 0 });
    const e3v2 = emailTrialClaim(rotated(), E3)!.write.digest;
    const rows = await prisma.saasTrialClaim.findMany({
      where: { productId, digest: { in: [digestOf(E3), e3v2] } },
      orderBy: { keyVersion: "asc" },
    });
    expect(rows.map((x) => x.keyVersion)).toEqual([1, 2]);
  });

  it("076.3 identidade vinculada do titular vira registro por provedor", async () => {
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: E2 } });
    await prisma.userIdentity.create({
      data: {
        userId: owner.id,
        provider: "google",
        issuer: "https://accounts.google.com",
        subject: `g-${RUN}`,
      },
    });
    const r = await backfillTrialClaims(prisma, keyring, {
      apply: true,
      now: NOW,
      productId,
    });
    expect(r).toMatchObject({ candidatos: 5, gravados: 1, pendentes: 0 });
    const provider = await prisma.saasTrialClaim.findFirstOrThrow({
      where: { productId, kind: "provider" },
    });
    // Validade da concessão original (E2: 2026-10-01), não da execução.
    expect(provider.expiresAt.toISOString()).toBe("2028-10-01T12:00:00.000Z");
    expect(JSON.stringify(provider)).not.toContain(`g-${RUN}`);
  });

  it("076.3 marca: só a execução completa, gravando e sem pendência, libera o teste", async () => {
    // Com --product-id: nunca grava a marca.
    const scoped = await backfillTrialClaims(prisma, keyring, {
      apply: true,
      now: NOW,
      productId,
    });
    expect(scoped.pendentes).toBe(0);
    expect(scoped.concluido).toBe(false);
    // Report completo: lê, não grava.
    const report = await backfillTrialClaims(prisma, keyring, {
      apply: false,
      now: NOW,
    });
    expect(report.concluido).toBe(false);
    expect(await prisma.saasTrialClaimBackfill.count()).toBe(0);

    const before = new Set(
      (await prisma.saasTrialClaim.findMany({ select: { id: true } })).map(
        (c) => c.id,
      ),
    );
    try {
      const full = await backfillTrialClaims(prisma, keyring, {
        apply: true,
        now: NOW,
      });
      expect(full).toMatchObject({ pendentes: 0, concluido: true });
      const marker = await prisma.saasTrialClaimBackfill.findUniqueOrThrow({
        where: { keyVersion: 1 },
      });
      expect(marker.candidates).toBe(full.candidatos);
      // A troca de segredo com a anterior configurada continua liberada; só
      // a nova versão sozinha (sem a anterior) volta a exigir o backfill.
      const withPrevious = await backfillTrialClaims(prisma, rotated(), {
        apply: false,
        now: NOW,
      });
      expect(withPrevious.concluido).toBe(true);
      const onlyV2 = trialClaimKeyringFromEnv({
        TRIAL_CLAIM_HMAC_SECRET: "o".repeat(40),
        TRIAL_CLAIM_HMAC_KEY_VERSION: "2",
      }) as TrialClaimKeyring;
      const alone = await backfillTrialClaims(prisma, onlyV2, {
        apply: false,
        now: NOW,
      });
      expect(alone.concluido).toBe(false);
    } finally {
      await prisma.saasTrialClaimBackfill.deleteMany({});
      // Registros que a execução completa gravou para OUTROS produtos (sobras
      // de outras suítes) saem, para não travar a limpeza delas.
      const after = await prisma.saasTrialClaim.findMany({
        where: { productId: { not: productId } },
        select: { id: true },
      });
      const extra = after.map((c) => c.id).filter((id) => !before.has(id));
      if (extra.length) {
        await prisma.saasTrialClaim.deleteMany({
          where: { id: { in: extra } },
        });
      }
    }
  });
});
