/**
 * Sessão do painel lida pelo backend NestJS a partir do cookie do Auth.js.
 * Postgres real: cada regra do `jwt` callback do Next é provada contra o banco.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npx vitest run Back_end/src/lib/auth/session-from-cookie.integration
 */
import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
requireTestDatabaseUrl();
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import {
  REVOCATION_RECHECK_MS,
  sessionFromCookieHeader,
} from "./session-from-cookie";

const SEGREDO = "segredo-de-teste-da-sessao-somente-local";
const COOKIE = "authjs.session-token";
const COOKIE_SEGURO = "__Secure-authjs.session-token";

const sfx = randomUUID().slice(0, 8);
const TA = `sfc-a-${sfx}`;
const criados = { users: [] as string[], tenants: [] as string[] };

async function usuario(
  opts: { active?: boolean; sessionsValidFrom?: Date | null } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@sessao.test`,
      password: "x",
      name: "Pessoa Teste",
      role: "colaborador",
      active: opts.active ?? true,
      spaces: ["solar"],
      sessionsValidFrom: opts.sessionsValidFrom ?? null,
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId: TA, userId: user.id, role: "member", active: true },
  });
  return user;
}

async function cookieDe(
  claims: Record<string, unknown>,
  opts: { nome?: string; segredo?: string } = {},
) {
  const nome = opts.nome ?? COOKIE;
  const valor = await encode({
    token: claims,
    secret: opts.segredo ?? SEGREDO,
    salt: nome,
  });
  return `${nome}=${valor}`;
}

beforeEach(async () => {
  await prisma.tenant.create({ data: { id: TA, slug: TA, name: TA } });
  criados.tenants.push(TA);
});

afterEach(async () => {
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

const ler = (cookie: string | null, nowMs?: number) =>
  sessionFromCookieHeader(cookie, { secret: SEGREDO, nowMs });

describe("falha fechada", () => {
  it("sem cookie, ou sem segredo configurado: sem sessão", async () => {
    const u = await usuario();
    const c = await cookieDe({ id: u.id });
    expect(await ler(null)).toBeNull();
    expect(await sessionFromCookieHeader(c, { secret: "" })).toBeNull();
  });

  it("cookie adulterado ou cifrado com outro segredo: sem sessão", async () => {
    const u = await usuario();
    expect(await ler(`${COOKIE}=nao-e-um-jwe-valido`)).toBeNull();
    expect(
      await ler(
        await cookieDe({ id: u.id }, { segredo: "outro-segredo-qualquer" }),
      ),
    ).toBeNull();
  });
});

describe("mesmas regras do jwt callback do Next", () => {
  it("dentro do cache de 60 s vale o token, como no Next", async () => {
    const u = await usuario();
    const agora = Date.now();
    const c = await cookieDe({
      id: u.id,
      role: "admin", // diferente do banco: prova que não reconsultou
      spaces: ["marketing"],
      tenantId: TA,
      checkedAt: agora - 1_000,
    });
    const s = await ler(c, agora);
    expect(s?.user).toMatchObject({
      id: u.id,
      role: "admin",
      spaces: ["marketing"],
    });
  });

  it("passado o cache, papel, espaços e tenant vêm do banco", async () => {
    const u = await usuario();
    const agora = Date.now();
    const c = await cookieDe({
      id: u.id,
      role: "admin",
      spaces: ["marketing"],
      tenantId: "outro-tenant",
      checkedAt: agora - REVOCATION_RECHECK_MS - 1,
    });
    const s = await ler(c, agora);
    expect(s?.user).toMatchObject({
      id: u.id,
      role: "colaborador",
      spaces: ["solar"],
      tenantId: TA,
    });
  });

  it("sessão revogada (sessionsValidFrom depois da emissão): sem sessão", async () => {
    const u = await usuario({
      sessionsValidFrom: new Date(Date.now() + 60 * 60 * 1000),
    });
    expect(await ler(await cookieDe({ id: u.id }))).toBeNull();
  });

  it("usuário desativado: sem sessão", async () => {
    const u = await usuario({ active: false });
    expect(await ler(await cookieDe({ id: u.id }))).toBeNull();
  });

  it("usuário inexistente: sem sessão", async () => {
    expect(await ler(await cookieDe({ id: randomUUID() }))).toBeNull();
  });

  it("sessão curta vencida: sem sessão, mesmo dentro do cache", async () => {
    const u = await usuario();
    const agora = Date.now();
    const c = await cookieDe({
      id: u.id,
      checkedAt: agora,
      sessionExpiresAt: agora - 1,
    });
    expect(await ler(c, agora)).toBeNull();
  });

  it("cookie de HTTPS (__Secure-) é lido com o nome seguro", async () => {
    const u = await usuario();
    const s = await ler(await cookieDe({ id: u.id }, { nome: COOKIE_SEGURO }));
    expect(s?.user.id).toBe(u.id);
  });
});
