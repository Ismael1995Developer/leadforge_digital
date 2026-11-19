/**
 * Demonstração do LegisPro para afiliados (Feature-047.4): link pessoal com
 * validade, revogável, um vivo por afiliado, e o token de entrada assinado
 * com finalidade `demo` preso ao escritório de demonstração. Banco `_test`.
 */
import { createHmac, randomUUID } from "crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { createAffiliate, setCodeActive } from "./repository";
import {
  enterAffiliateDemo,
  grantAffiliateDemo,
  hashDemoToken,
  isDemoTokenShape,
  revokeAffiliateDemo,
} from "./demo";

const RUN = `dm${Date.now()}`;
const NOW = new Date("2026-11-18T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const SECRET = "segredo-de-teste-047";
const ENV = {
  LEGISPRO_PLATFORM_SECRET: SECRET,
  LEGISPRO_PUBLIC_URL: "https://legispro.exemplo.test/",
  LEGISPRO_DEMO_TENANT_SLUG: "demo-afiliados",
};
const codeIds: string[] = [];

async function afiliado() {
  const a = await createAffiliate(prisma, {
    name: `Afiliado ${RUN}`,
    email: `${randomUUID()}@${RUN}.test`,
    commissionBps: 1000,
  });
  codeIds.push(a.id);
  return a;
}

/** Abre o token de entrada como o LegisPro abriria (HMAC do mesmo segredo). */
function abrirEntrada(redirectUrl: string) {
  const url = new URL(redirectUrl);
  const token = url.searchParams.get("token") ?? "";
  const [body, sig] = token.split(".");
  const esperado = createHmac("sha256", SECRET)
    .update(body)
    .digest("base64url");
  expect(sig).toBe(esperado);
  return {
    path: `${url.origin}${url.pathname}`,
    payload: JSON.parse(Buffer.from(body, "base64url").toString("utf8")),
  };
}

afterAll(async () => {
  await prisma.saasAffiliateDemoGrant.deleteMany({
    where: { codeId: { in: codeIds } },
  });
  await prisma.saasReferralCode.deleteMany({ where: { id: { in: codeIds } } });
  await prisma.$disconnect();
});

describe("demonstração do afiliado (Feature-047.4)", () => {
  it("libera um link de uso pessoal e só o hash fica no banco", async () => {
    const a = await afiliado();
    const g = await grantAffiliateDemo(prisma, {
      codeId: a.id,
      actorId: "master-1",
      days: 30,
      now: NOW,
    });
    expect(isDemoTokenShape(g.token)).toBe(true);
    expect(g.expiresAt).toBe(new Date(NOW.getTime() + 30 * DAY).toISOString());
    const rows = await prisma.saasAffiliateDemoGrant.findMany({
      where: { codeId: a.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashDemoToken(g.token));
    expect(rows[0].tokenHash).not.toContain(g.token);
  });

  it("entrar assina o token de demo para o escritório de demonstração", async () => {
    const a = await afiliado();
    const g = await grantAffiliateDemo(prisma, {
      codeId: a.id,
      actorId: "master-1",
      now: NOW,
    });
    const r = await enterAffiliateDemo(prisma, {
      token: g.token,
      now: NOW,
      env: ENV,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.codeId).toBe(a.id);
    const { path, payload } = abrirEntrada(r.redirectUrl);
    expect(path).toBe("https://legispro.exemplo.test/api/platform/demo/enter");
    expect(payload).toMatchObject({
      tenantSlug: "demo-afiliados",
      masterEmail: `afiliado:${a.code}`,
      purpose: "demo",
    });
    expect(payload.exp - payload.iat).toBe(60);
    // cada entrada gera um jti novo (o LegisPro aceita cada um uma vez só)
    const r2 = await enterAffiliateDemo(prisma, {
      token: g.token,
      now: NOW,
      env: ENV,
    });
    expect(r2.ok && abrirEntrada(r2.redirectUrl).payload.jti).not.toBe(
      payload.jti,
    );
    const row = await prisma.saasAffiliateDemoGrant.findUniqueOrThrow({
      where: { tokenHash: hashDemoToken(g.token) },
    });
    expect(row.useCount).toBe(2);
    expect(row.lastUsedAt?.toISOString()).toBe(NOW.toISOString());
  });

  it("liberar de novo desativa o link anterior", async () => {
    const a = await afiliado();
    const g1 = await grantAffiliateDemo(prisma, {
      codeId: a.id,
      actorId: "master-1",
      now: NOW,
    });
    const g2 = await grantAffiliateDemo(prisma, {
      codeId: a.id,
      actorId: "master-1",
      now: NOW,
    });
    expect(
      await enterAffiliateDemo(prisma, { token: g1.token, now: NOW, env: ENV }),
    ).toEqual({ ok: false, reason: "revoked" });
    expect(
      (
        await enterAffiliateDemo(prisma, {
          token: g2.token,
          now: NOW,
          env: ENV,
        })
      ).ok,
    ).toBe(true);
  });

  it("revogado, vencido e afiliado desativado não entram", async () => {
    const a = await afiliado();
    const g = await grantAffiliateDemo(prisma, {
      codeId: a.id,
      actorId: "master-1",
      days: 7,
      now: NOW,
    });
    const depois = new Date(NOW.getTime() + 7 * DAY);
    expect(
      await enterAffiliateDemo(prisma, {
        token: g.token,
        now: depois,
        env: ENV,
      }),
    ).toEqual({ ok: false, reason: "expired" });

    await setCodeActive(prisma, a.id, false);
    expect(
      await enterAffiliateDemo(prisma, { token: g.token, now: NOW, env: ENV }),
    ).toEqual({ ok: false, reason: "inactive" });

    expect(await revokeAffiliateDemo(prisma, { codeId: a.id, now: NOW })).toBe(
      1,
    );
    expect(
      await enterAffiliateDemo(prisma, { token: g.token, now: NOW, env: ENV }),
    ).toEqual({ ok: false, reason: "revoked" });
  });

  it("afiliado desativado não recebe demonstração nova; validade fora do limite é recusada", async () => {
    const a = await afiliado();
    await expect(
      grantAffiliateDemo(prisma, { codeId: a.id, actorId: "m", days: 91 }),
    ).rejects.toThrow(/1 a 90 dias/);
    await setCodeActive(prisma, a.id, false);
    await expect(
      grantAffiliateDemo(prisma, { codeId: a.id, actorId: "m" }),
    ).rejects.toThrow(/Ative o afiliado/);
  });

  it("token malformado ou desconhecido é inválido; sem env vira not_configured", async () => {
    expect(
      await enterAffiliateDemo(prisma, { token: "curto", now: NOW, env: ENV }),
    ).toEqual({ ok: false, reason: "invalid" });
    expect(
      await enterAffiliateDemo(prisma, {
        token: "A".repeat(43),
        now: NOW,
        env: ENV,
      }),
    ).toEqual({ ok: false, reason: "invalid" });

    const a = await afiliado();
    const g = await grantAffiliateDemo(prisma, {
      codeId: a.id,
      actorId: "master-1",
      now: NOW,
    });
    for (const faltando of Object.keys(ENV)) {
      const env = { ...ENV, [faltando]: "" };
      expect(
        await enterAffiliateDemo(prisma, { token: g.token, now: NOW, env }),
      ).toEqual({ ok: false, reason: "not_configured" });
    }
    // sem configuração não conta uso
    const row = await prisma.saasAffiliateDemoGrant.findUniqueOrThrow({
      where: { tokenHash: hashDemoToken(g.token) },
    });
    expect(row.useCount).toBe(0);
  });
});
