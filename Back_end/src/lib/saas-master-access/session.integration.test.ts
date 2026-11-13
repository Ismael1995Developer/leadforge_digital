/**
 * Feature-030 — acesso de suporte do Master, contra o Postgres de teste.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-master-access/session.integration.test.ts --maxWorkers=1
 *
 * Sem rede: o token do Legispro é conferido aqui com o mesmo HMAC que o
 * Legispro usa. Apaga tudo o que cria.
 */
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { insertOrganization } from "../saas-catalog/repository";
import {
  FLOW_SUPPORT_TTL_MS,
  endFlowSupport,
  resolveFlowSupport,
  startFlowSupport,
  startLegisproSupport,
  supportCookieValue,
} from "./session";

const RUN = `f030-${Date.now()}`;
const NOW = new Date("2032-03-01T12:00:00.000Z");
const REASON = "Cliente pediu ajuda com o funil";
const userIds: string[] = [];
const orgIds: string[] = [];
const tenantIds: string[] = [];

async function user(
  suffix: string,
  options: { master?: boolean; twoFactor?: boolean } = {},
) {
  const row = await prisma.user.create({
    data: {
      email: `${RUN}-${suffix}@example.test`,
      password: "!sem-login",
      name: "Pessoa",
      role: "admin",
      isMasterAdmin: options.master ?? true,
      twoFactorEnabled: options.twoFactor ?? true,
      emailVerifiedAt: NOW,
      kind: "HUMAN",
      active: true,
    },
  });
  userIds.push(row.id);
  return row;
}

async function org(suffix: string, withTenant = true) {
  const row = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${suffix}`),
  );
  orgIds.push(row.id);
  if (withTenant) {
    const tenant = await prisma.tenant.create({
      data: {
        id: `${RUN}-t-${suffix}`,
        slug: `${RUN}-t-${suffix}`,
        name: `${RUN}-${suffix}`,
      },
    });
    tenantIds.push(tenant.id);
    await prisma.saasOrganization.update({
      where: { id: row.id },
      data: { tenantId: tenant.id },
    });
  }
  return row;
}

beforeAll(() => {
  requireTestDatabaseUrl();
  vi.stubEnv("AUTH_SECRET", "segredo-de-teste-do-suporte-123456");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.saasSupportSession.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("sessão de suporte no Flow", () => {
  it("Master com 2FA abre, resolve para o tenant da organização e encerra", async () => {
    const master = await user("master");
    const o = await org("ok");
    const started = await startFlowSupport({
      masterUserId: master.id,
      organizationId: o.id,
      reason: REASON,
      now: NOW,
    });
    const support = await resolveFlowSupport(master.id, started.cookie, NOW);
    expect(support).toMatchObject({
      organizationId: o.id,
      tenantId: `${RUN}-t-ok`,
    });
    const row = await prisma.saasSupportSession.findUniqueOrThrow({
      where: { id: started.sessionId },
    });
    expect(row).toMatchObject({ reason: REASON, productKey: "leadforge_flow" });

    await endFlowSupport(master.id, started.cookie, NOW);
    expect(await resolveFlowSupport(master.id, started.cookie, NOW)).toBeNull();
  });

  it("recusa quem não é Master, Master sem 2FA, motivo curto e organização sem tenant", async () => {
    const colaborador = await user("colab", { master: false });
    const sem2fa = await user("sem2fa", { twoFactor: false });
    const master = await user("master2");
    const o = await org("recusas");
    const semTenant = await org("sem-tenant", false);
    await expect(
      startFlowSupport({
        masterUserId: colaborador.id,
        organizationId: o.id,
        reason: REASON,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      startFlowSupport({
        masterUserId: sem2fa.id,
        organizationId: o.id,
        reason: REASON,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      startFlowSupport({
        masterUserId: master.id,
        organizationId: o.id,
        reason: "curto",
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      startFlowSupport({
        masterUserId: master.id,
        organizationId: semTenant.id,
        reason: REASON,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await prisma.saasSupportSession.count({
        where: { organizationId: { in: [o.id, semTenant.id] } },
      }),
    ).toBe(0);
  });

  it("não vale vencida, de outro usuário, forjada ou depois de o Master perder o 2FA", async () => {
    const master = await user("master3");
    const outro = await user("master4");
    const o = await org("validade");
    const { cookie, sessionId } = await startFlowSupport({
      masterUserId: master.id,
      organizationId: o.id,
      reason: REASON,
      now: NOW,
    });
    const depois = new Date(NOW.getTime() + FLOW_SUPPORT_TTL_MS + 1);
    expect(await resolveFlowSupport(master.id, cookie, depois)).toBeNull();
    expect(await resolveFlowSupport(outro.id, cookie, NOW)).toBeNull();
    expect(
      await resolveFlowSupport(master.id, `${sessionId}.assinatura-falsa`, NOW),
    ).toBeNull();
    expect(await resolveFlowSupport(master.id, "lixo", NOW)).toBeNull();
    // Cookie de uma sessão assinada que não existe no banco.
    expect(
      await resolveFlowSupport(
        master.id,
        supportCookieValue("cl000000000000000000000000"),
        NOW,
      ),
    ).toBeNull();

    await prisma.user.update({
      where: { id: master.id },
      data: { twoFactorEnabled: false },
    });
    expect(await resolveFlowSupport(master.id, cookie, NOW)).toBeNull();
  });
});

describe("entrada no Legispro", () => {
  it("sem configuração devolve 503 e não grava", async () => {
    const master = await user("master-lp0");
    const o = await org("lp-sem-config");
    await expect(
      startLegisproSupport({
        masterUserId: master.id,
        organizationId: o.id,
        reason: REASON,
        env: {},
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(
      await prisma.saasSupportSession.count({
        where: { organizationId: o.id },
      }),
    ).toBe(0);
  });

  it("grava a entrada e devolve token no formato que o Legispro confere", async () => {
    const master = await user("master-lp");
    const o = await org("lp");
    const secret = "segredo-da-plataforma-de-teste-0123456789";
    const { redirectUrl } = await startLegisproSupport({
      masterUserId: master.id,
      organizationId: o.id,
      reason: REASON,
      now: NOW,
      env: {
        LEGISPRO_PLATFORM_SECRET: secret,
        LEGISPRO_PUBLIC_URL: "https://legispro.exemplo.test/",
      },
    });
    const url = new URL(redirectUrl);
    expect(url.origin + url.pathname).toBe(
      "https://legispro.exemplo.test/api/platform/support/enter",
    );
    const token = url.searchParams.get("token")!;
    const [body, sig] = token.split(".");
    expect(sig).toBe(
      createHmac("sha256", secret).update(body!).digest("base64url"),
    );
    const payload = JSON.parse(Buffer.from(body!, "base64url").toString());
    expect(payload).toMatchObject({
      tenantSlug: `org-${o.id}`,
      masterEmail: master.email,
    });
    expect(payload.exp - payload.iat).toBe(60);
    const row = await prisma.saasSupportSession.findUniqueOrThrow({
      where: { id: payload.jti },
    });
    expect(row).toMatchObject({
      productKey: "erp_juridico",
      masterUserId: master.id,
    });
  });
});
