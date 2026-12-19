/**
 * Feature-076.2 — Postgres real: travas da migration `social_login_076`.
 *
 * Prova no banco (não no código) o que a 076 promete:
 * - identidade externa única por `(issuer, subject)`, com emissor
 *   normalizado (sem isso, duas grafias do mesmo emissor furariam a
 *   unicidade);
 * - vinculação concorrente: a mesma identidade para várias contas, ou várias
 *   identidades do mesmo provedor para uma conta, deixa UMA linha só;
 * - ticket de uso único: consumo simultâneo vale uma vez, validade curta;
 * - registro de teste: concessões simultâneas do mesmo digest deixam uma
 *   linha; nada de e-mail, usuário ou organização na tabela;
 * - nenhuma coluna para token do provedor;
 * - contas existentes e novas nascem com `hasPassword = true`.
 *
 * Como rodar: TEST_DATABASE_URL apontando para um banco _test/_ci com as
 * migrations aplicadas; `npx vitest run Back_end/database/migrations/20270101100000_social_login_076`.
 */

import { createHash, randomUUID } from "node:crypto";

import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

const RUN = `m076-${randomUUID().slice(0, 8)}`;
const GOOGLE = "https://accounts.google.com";
const TID_A = "11111111-2222-4333-8444-555555555555";
const TID_B = "66666666-7777-4888-9999-aaaaaaaaaaaa";
const ms = (tid: string) => `https://login.microsoftonline.com/${tid}/v2.0`;
const hex = (v: string) => createHash("sha256").update(v).digest("hex");

const userIds: string[] = [];
let productId = "";

async function user(label: string) {
  const u = await prisma.user.create({
    data: {
      email: `${RUN}-${label}@exemplo.test`,
      password: "$2a$10$hash-ficticio-de-teste",
      name: label,
    },
  });
  userIds.push(u.id);
  return u;
}

/** Código do erro do Postgres por trás do erro do Prisma. */
function pgCode(err: unknown): string | undefined {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = err.meta as { code?: string } | undefined;
    return err.code === "P2002" ? "23505" : (meta?.code ?? err.code);
  }
  const m = /SQLSTATE[^0-9A-Z]*([0-9A-Z]{5})|code: "([0-9A-Z]{5})"/.exec(
    String(err),
  );
  return m?.[1] ?? m?.[2];
}

async function rejects(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return String(err);
  }
  throw new Error("era para o banco recusar");
}

beforeAll(async () => {
  requireTestDatabaseUrl();
  const product = await prisma.saasProduct.create({
    data: { key: `${RUN}-produto`, name: `${RUN} produto` },
  });
  productId = product.id;
});

afterAll(async () => {
  await prisma.saasTrialClaim.deleteMany({ where: { productId } });
  await prisma.saasProduct.deleteMany({ where: { id: productId } });
  // Tickets de cadastro não têm usuário (a cascata não os alcança): saem
  // pelo `subject` desta execução.
  await prisma.socialAuthTicket.deleteMany({
    where: { subject: { startsWith: RUN } },
  });
  // Cascata: identidades e tickets de login saem com o usuário.
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("User.hasPassword", () => {
  it("conta nova nasce com senha (default true) e o campo é gravável", async () => {
    const u = await user("default");
    expect(u.hasPassword).toBe(true);
    const social = await prisma.user.update({
      where: { id: u.id },
      data: { hasPassword: false },
    });
    expect(social.hasPassword).toBe(false);
    expect(social.twoFactorEnabled).toBe(u.twoFactorEnabled);
  });

  it("nenhuma conta do banco ficou sem senha pela migration", async () => {
    const semSenha = await prisma.user.count({
      where: { hasPassword: false, NOT: { email: { startsWith: RUN } } },
    });
    expect(semSenha).toBe(0);
  });
});

describe("UserIdentity — unicidade e formato", () => {
  it("mesma identidade disputada por 8 contas ao mesmo tempo: só uma vincula", async () => {
    const users = await Promise.all(
      Array.from({ length: 8 }, (_, i) => user(`disputa-${i}`)),
    );
    const subject = `${RUN}-sub-disputado`;
    const results = await Promise.allSettled(
      users.map((u) =>
        prisma.userIdentity.create({
          data: { userId: u.id, provider: "google", issuer: GOOGLE, subject },
        }),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    const fail = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    expect(ok).toHaveLength(1);
    expect(fail.map((r) => pgCode(r.reason))).toEqual(Array(7).fill("23505"));
    expect(
      await prisma.userIdentity.count({ where: { issuer: GOOGLE, subject } }),
    ).toBe(1);
  });

  it("uma conta recebendo 5 contas Google diferentes ao mesmo tempo: fica uma", async () => {
    const u = await user("um-por-provedor");
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        prisma.userIdentity.create({
          data: {
            userId: u.id,
            provider: "google",
            issuer: GOOGLE,
            subject: `${RUN}-g-${i}`,
          },
        }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.userIdentity.count({ where: { userId: u.id } })).toBe(
      1,
    );
  });

  it("mesmo sub em diretórios Microsoft diferentes são identidades diferentes", async () => {
    const [a, b] = [await user("ms-a"), await user("ms-b")];
    const subject = `${RUN}-ms-sub`;
    await prisma.userIdentity.create({
      data: { userId: a.id, provider: "microsoft", issuer: ms(TID_A), subject },
    });
    await prisma.userIdentity.create({
      data: { userId: b.id, provider: "microsoft", issuer: ms(TID_B), subject },
    });
    expect(await prisma.userIdentity.count({ where: { subject } })).toBe(2);
  });

  it("Google e Microsoft na mesma conta convivem", async () => {
    const u = await user("dois-provedores");
    await prisma.userIdentity.create({
      data: {
        userId: u.id,
        provider: "google",
        issuer: GOOGLE,
        subject: `${RUN}-gx`,
      },
    });
    await prisma.userIdentity.create({
      data: {
        userId: u.id,
        provider: "microsoft",
        issuer: ms(TID_A),
        subject: `${RUN}-mx`,
      },
    });
    expect(await prisma.userIdentity.count({ where: { userId: u.id } })).toBe(
      2,
    );
  });

  it.each([
    [
      "Google sem https (grafia que furaria a unicidade)",
      "google",
      "accounts.google.com",
      "s1",
    ],
    ["Google com barra no fim", "google", `${GOOGLE}/`, "s2"],
    ["Google com emissor da Microsoft", "google", ms(TID_A), "s3"],
    [
      "Microsoft common",
      "microsoft",
      "https://login.microsoftonline.com/common/v2.0",
      "s4",
    ],
    [
      "Microsoft modelo {tenantid}",
      "microsoft",
      "https://login.microsoftonline.com/{tenantid}/v2.0",
      "s5",
    ],
    ["Microsoft tid em maiúsculas", "microsoft", ms(TID_B.toUpperCase()), "s6"],
    [
      "Microsoft de outro host",
      "microsoft",
      `https://evil.example/${TID_A}/v2.0`,
      "s7",
    ],
    ["provedor fora da lista", "facebook", GOOGLE, "s8"],
    ["subject com espaço", "google", GOOGLE, "a b"],
    ["subject vazio", "google", GOOGLE, ""],
    ["subject com 256 caracteres", "google", GOOGLE, "x".repeat(256)],
    ["subject com acento", "google", GOOGLE, "joão"],
  ])("CHECK recusa: %s", async (_l, provider, issuer, subject) => {
    const u = await user(`check-${randomUUID().slice(0, 6)}`);
    const err = await rejects(
      prisma.userIdentity.create({
        data: { userId: u.id, provider, issuer, subject },
      }),
    );
    expect(err).toMatch(/UserIdentity_(provider_issuer|subject)_check/);
  });

  it("CHECK recusa e-mail de exibição em maiúsculas", async () => {
    const u = await user("email-maiusculo");
    const err = await rejects(
      prisma.userIdentity.create({
        data: {
          userId: u.id,
          provider: "google",
          issuer: GOOGLE,
          subject: `${RUN}-em`,
          emailAtLink: "Pessoa@Gmail.com",
        },
      }),
    );
    expect(err).toMatch(/UserIdentity_emailAtLink_check/);
  });

  it("excluir a conta apaga as identidades e os tickets dela (cascata)", async () => {
    const u = await user("cascata");
    await prisma.userIdentity.create({
      data: {
        userId: u.id,
        provider: "google",
        issuer: GOOGLE,
        subject: `${RUN}-cas`,
      },
    });
    await prisma.socialAuthTicket.create({
      data: ticketData({ purpose: "login", userId: u.id }),
    });
    await prisma.user.delete({ where: { id: u.id } });
    expect(await prisma.userIdentity.count({ where: { userId: u.id } })).toBe(
      0,
    );
    expect(
      await prisma.socialAuthTicket.count({ where: { userId: u.id } }),
    ).toBe(0);
  });
});

function ticketData(
  over: Partial<Prisma.SocialAuthTicketUncheckedCreateInput> = {},
) {
  const now = new Date();
  return {
    tokenHash: hex(randomUUID()),
    purpose: "signup",
    provider: "google",
    issuer: GOOGLE,
    subject: `${RUN}-t-${randomUUID().slice(0, 6)}`,
    email: "pessoa@gmail.com",
    browserBindingHash: hex(randomUUID()),
    createdAt: now,
    expiresAt: new Date(now.getTime() + 5 * 60_000),
    // Feature-076.5: o ticket de cadastro exige o contexto original.
    ...((over.purpose ?? "signup") === "signup"
      ? {
          signupContext: {
            v: 1,
            productKey: "erp_juridico",
            intent: "trial",
            ref: null,
          },
        }
      : {}),
    ...over,
  } satisfies Prisma.SocialAuthTicketUncheckedCreateInput;
}

describe("SocialAuthTicket — uso único e validade curta", () => {
  it("10 consumos simultâneos do mesmo ticket: vale uma vez", async () => {
    const t = await prisma.socialAuthTicket.create({ data: ticketData() });
    const now = new Date();
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        prisma.socialAuthTicket.updateMany({
          where: {
            tokenHash: t.tokenHash,
            usedAt: null,
            expiresAt: { gt: now },
          },
          data: { usedAt: now },
        }),
      ),
    );
    expect(results.reduce((n, r) => n + r.count, 0)).toBe(1);
  });

  it("ticket vencido não é consumido", async () => {
    const createdAt = new Date(Date.now() - 20 * 60_000);
    const t = await prisma.socialAuthTicket.create({
      data: ticketData({
        createdAt,
        expiresAt: new Date(createdAt.getTime() + 5 * 60_000),
      }),
    });
    const r = await prisma.socialAuthTicket.updateMany({
      where: {
        tokenHash: t.tokenHash,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { usedAt: new Date() },
    });
    expect(r.count).toBe(0);
  });

  it("tokenHash repetido é recusado", async () => {
    const t = await prisma.socialAuthTicket.create({ data: ticketData() });
    const err = await rejects(
      prisma.socialAuthTicket.create({
        data: ticketData({ tokenHash: t.tokenHash }),
      }),
    );
    expect(err).toMatch(/Unique constraint|tokenHash/);
  });

  it.each([
    [
      "cadastro com usuário",
      { purpose: "signup", userIdFromUser: true },
      /purpose_check/,
    ],
    ["login sem usuário", { purpose: "login" }, /purpose_check/],
    ["vínculo sem usuário", { purpose: "link" }, /purpose_check/],
    ["propósito desconhecido", { purpose: "admin" }, /purpose_check/],
  ] as const)("CHECK recusa: %s", async (_l, over, re) => {
    const userId =
      "userIdFromUser" in over ? (await user("tk-u")).id : undefined;
    const err = await rejects(
      prisma.socialAuthTicket.create({
        data: ticketData({
          purpose: over.purpose,
          ...(userId ? { userId } : {}),
        }),
      }),
    );
    expect(err).toMatch(re);
  });

  it.each([
    [
      // 076.5: cadastro até 30 min; o teto de 10 min do login está na
      // suíte da migration 076.5.
      "validade acima de 30 minutos no cadastro",
      (c: Date) => ({ expiresAt: new Date(c.getTime() + 31 * 60_000) }),
      /window_check/,
    ],
    [
      "vence antes de nascer",
      (c: Date) => ({ expiresAt: new Date(c.getTime() - 1000) }),
      /window_check/,
    ],
    [
      "usado antes de nascer",
      (c: Date) => ({ usedAt: new Date(c.getTime() - 1000) }),
      /window_check/,
    ],
    [
      "hash do ticket fora de hex",
      () => ({ tokenHash: "Z".repeat(64) }),
      /hashes_check/,
    ],
    [
      "hash do navegador curto",
      () => ({ browserBindingHash: "abc" }),
      /hashes_check/,
    ],
    [
      "e-mail em maiúsculas",
      () => ({ email: "Pessoa@Gmail.com" }),
      /text_check/,
    ],
    [
      "emissor não normalizado",
      () => ({ issuer: "accounts.google.com" }),
      /provider_issuer_check/,
    ],
  ] as const)("CHECK recusa: %s", async (_l, over, re) => {
    const createdAt = new Date();
    const err = await rejects(
      prisma.socialAuthTicket.create({
        data: ticketData({ createdAt, ...over(createdAt) }),
      }),
    );
    expect(err).toMatch(re);
  });
});

describe("SaasTrialClaim — registro mínimo e único", () => {
  const claim = (
    digest: string,
    over: Partial<Prisma.SaasTrialClaimUncheckedCreateInput> = {},
  ) => {
    const createdAt = new Date();
    return {
      productId,
      kind: "email",
      keyVersion: 1,
      digest,
      createdAt,
      expiresAt: new Date(createdAt.getTime() + 86_400_000),
      ...over,
    } satisfies Prisma.SaasTrialClaimUncheckedCreateInput;
  };

  it("6 concessões simultâneas do mesmo e-mail: um registro", async () => {
    const digest = hex(`${RUN}-email`);
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        prisma.saasTrialClaim.create({ data: claim(digest) }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      await prisma.saasTrialClaim.count({ where: { productId, digest } }),
    ).toBe(1);
  });

  it("o mesmo digest como e-mail e como provedor não colide", async () => {
    const digest = hex(`${RUN}-tipos`);
    await prisma.saasTrialClaim.create({ data: claim(digest) });
    await prisma.saasTrialClaim.create({
      data: claim(digest, { kind: "provider" }),
    });
    expect(
      await prisma.saasTrialClaim.count({ where: { productId, digest } }),
    ).toBe(2);
  });

  it.each([
    ["tipo desconhecido", { kind: "telefone" }, /kind_check/],
    ["versão zero", { keyVersion: 0 }, /keyVersion_check/],
    [
      "digest em maiúsculas",
      { digest: hex("x").toUpperCase() },
      /digest_check/,
    ],
    ["digest curto", { digest: "abc" }, /digest_check/],
    [
      "e-mail no lugar do digest",
      { digest: "pessoa@gmail.com" },
      /digest_check/,
    ],
  ] as const)("CHECK recusa: %s", async (_l, over, re) => {
    const err = await rejects(
      prisma.saasTrialClaim.create({ data: claim(hex(randomUUID()), over) }),
    );
    expect(err).toMatch(re);
  });

  it("CHECK recusa validade que não passa da criação", async () => {
    const createdAt = new Date();
    const err = await rejects(
      prisma.saasTrialClaim.create({
        data: claim(hex(randomUUID()), { createdAt, expiresAt: createdAt }),
      }),
    );
    expect(err).toMatch(/expiresAt_check/);
  });

  it("o produto não sai enquanto houver registro (RESTRICT)", async () => {
    const err = await rejects(
      prisma.saasProduct.delete({ where: { id: productId } }),
    );
    expect(err).toMatch(/Foreign key|SaasTrialClaim_productId_fkey|P2003/);
  });
});

describe("minimização: colunas das tabelas novas", () => {
  async function columns(table: string): Promise<string[]> {
    const rows = await prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = ${table}
      ORDER BY column_name`;
    return rows.map((r) => r.column_name);
  }

  it("nenhuma coluna para token do provedor", async () => {
    for (const table of ["UserIdentity", "SocialAuthTicket"]) {
      const cols = await columns(table);
      expect(
        cols.filter((c) => /access|refresh|id_?token|secret/i.test(c)),
      ).toEqual([]);
    }
  });

  it("UserIdentity e SocialAuthTicket têm só as colunas previstas", async () => {
    expect(await columns("UserIdentity")).toEqual([
      "createdAt",
      "emailAtLink",
      "emailOwnershipProven",
      "id",
      "issuer",
      "lastUsedAt",
      "provider",
      "subject",
      "userId",
    ]);
    // 076.5 somou contexto do cadastro e o HASH do código; nada de token.
    expect(await columns("SocialAuthTicket")).toEqual([
      "browserBindingHash",
      "codeAttempts",
      "codeHash",
      "codeSends",
      "createdAt",
      "email",
      "emailOwnershipProven",
      "expiresAt",
      "id",
      "issuer",
      "name",
      "provider",
      "purpose",
      "signupContext",
      "signupEmail",
      "subject",
      "tokenHash",
      "usedAt",
      "userId",
    ]);
  });

  it("SaasTrialClaim sem e-mail, usuário, organização nem tenant", async () => {
    expect(await columns("SaasTrialClaim")).toEqual([
      "createdAt",
      "digest",
      "expiresAt",
      "id",
      "keyVersion",
      "kind",
      "productId",
    ]);
  });
});
