/**
 * Feature-076.5 — Postgres real: travas da migration `social_signup_076_5`.
 *
 * Prova no banco (não no código):
 * - conta sem senha só com `hasPassword = false`; `hasPassword = true` exige
 *   hash (nada de "senha vazia" passando por conta com senha);
 * - ticket de cadastro exige contexto; login e vínculo não levam contexto nem
 *   código; prazo de 30 min no cadastro e 10 no login;
 * - código só como hash hexadecimal; tentativas e envios com teto.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/database/migrations/20270102100000_social_signup_076_5 --maxWorkers=1
 */

import { createHash, randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

const RUN = `m765-${randomUUID().slice(0, 8)}`;
const hex = (v: string) => createHash("sha256").update(v).digest("hex");
const CONTEXT = {
  v: 1,
  productKey: "erp_juridico",
  intent: "trial",
  ref: null,
};
const userIds: string[] = [];

async function rejects(p: Promise<unknown>) {
  await expect(p).rejects.toThrow(/check constraint|violates|23514/i);
}

function ticket(over: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    tokenHash: hex(randomUUID()),
    purpose: "signup",
    userId: null as string | null,
    provider: "google",
    issuer: "https://accounts.google.com",
    subject: `${RUN}-${randomUUID().slice(0, 6)}`,
    browserBindingHash: hex(randomUUID()),
    createdAt: now,
    expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
    signupContext: CONTEXT,
    ...over,
  };
}

afterAll(async () => {
  await prisma.socialAuthTicket.deleteMany({
    where: { subject: { startsWith: RUN } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("076.5 — senha opcional com coerência", () => {
  it("conta sem senha nasce com hasPassword=false; hasPassword=true sem hash é recusado", async () => {
    const ok = await prisma.user.create({
      data: {
        email: `${RUN}-social@exemplo.test`,
        password: null,
        hasPassword: false,
      },
    });
    userIds.push(ok.id);
    expect(ok.password).toBeNull();
    await rejects(
      prisma.user.create({
        data: { email: `${RUN}-ruim@exemplo.test`, password: null },
      }),
    );
    await rejects(
      prisma.user.update({ where: { id: ok.id }, data: { hasPassword: true } }),
    );
  });

  it("conta com senha continua como antes (default hasPassword=true)", async () => {
    const u = await prisma.user.create({
      data: { email: `${RUN}-senha@exemplo.test`, password: "$2a$04$hash" },
    });
    userIds.push(u.id);
    expect(u.hasPassword).toBe(true);
  });
});

describe("076.5 — ticket de cadastro", () => {
  it("cadastro exige contexto (objeto) e aceita até 30 min", async () => {
    const created = await prisma.socialAuthTicket.create({ data: ticket() });
    expect(created.purpose).toBe("signup");
    await rejects(
      prisma.socialAuthTicket.create({
        data: { ...ticket(), signupContext: undefined },
      }),
    );
    await rejects(
      prisma.socialAuthTicket.create({
        data: { ...ticket(), signupContext: ["lista"] },
      }),
    );
    const now = new Date();
    await rejects(
      prisma.socialAuthTicket.create({
        data: ticket({
          createdAt: now,
          expiresAt: new Date(now.getTime() + 31 * 60 * 1000),
        }),
      }),
    );
  });

  it("login não leva contexto nem código e continua com no máximo 10 min", async () => {
    const user = await prisma.user.create({
      data: { email: `${RUN}-login@exemplo.test`, password: "$2a$04$hash" },
    });
    userIds.push(user.id);
    const now = new Date();
    const login = {
      ...ticket({ signupContext: undefined }),
      purpose: "login",
      userId: user.id,
      expiresAt: new Date(now.getTime() + 5 * 60 * 1000),
    };
    await prisma.socialAuthTicket.create({ data: login });
    for (const extra of [
      { signupContext: CONTEXT },
      { signupEmail: "a@exemplo.test" },
      { codeHash: hex("x") },
      { codeSends: 1 },
      { expiresAt: new Date(now.getTime() + 20 * 60 * 1000) },
    ]) {
      await rejects(
        prisma.socialAuthTicket.create({
          data: { ...login, tokenHash: hex(randomUUID()), ...extra },
        }),
      );
    }
  });

  it("código só como hash; e-mail em minúsculas; tentativas e envios com teto", async () => {
    for (const extra of [
      { codeHash: "123456" },
      { signupEmail: "Maiusculo@Exemplo.test" },
      { codeAttempts: 6 },
      { codeSends: 4 },
      { codeAttempts: -1 },
    ]) {
      await rejects(prisma.socialAuthTicket.create({ data: ticket(extra) }));
    }
    const ok = await prisma.socialAuthTicket.create({
      data: ticket({
        codeHash: hex("123456"),
        signupEmail: "ok@exemplo.test",
        codeAttempts: 5,
        codeSends: 3,
      }),
    });
    expect(ok.codeAttempts).toBe(5);
  });
});
