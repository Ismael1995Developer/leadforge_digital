/**
 * Feature-076.6 — Postgres real: trava da migration `social_account_076_6`.
 *
 * Prova no banco (não no código):
 * - o ticket `reauth` existe só com usuário, como `login` e `link`;
 * - vale no máximo 10 minutos (a janela de 30 é só do cadastro);
 * - não leva contexto de cadastro nem código;
 * - finalidade fora da lista continua recusada.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/database/migrations/20270103100000_social_account_076_6 --maxWorkers=1
 */

import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

const RUN = `m766-${randomUUID().slice(0, 8)}`;
const hex = (v: string) => createHash("sha256").update(v).digest("hex");
let userId = "";

async function rejects(p: Promise<unknown>) {
  await expect(p).rejects.toThrow(/check constraint|violates|23514/i);
}

function ticket(over: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    tokenHash: hex(randomUUID()),
    purpose: "reauth",
    userId: userId as string | null,
    provider: "google",
    issuer: "https://accounts.google.com",
    subject: `${RUN}-${randomUUID().slice(0, 6)}`,
    browserBindingHash: hex(randomUUID()),
    createdAt: now,
    expiresAt: new Date(now.getTime() + 5 * 60 * 1000),
    ...over,
  };
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: `${RUN}@exemplo.test`, password: null, hasPassword: false },
  });
  userId = user.id;
});

afterAll(async () => {
  await prisma.socialAuthTicket.deleteMany({
    where: { subject: { startsWith: RUN } },
  });
  await prisma.user.deleteMany({ where: { id: userId } });
});

describe("076.6 — ticket de reautenticação", () => {
  it("reauth com usuário e prazo curto é aceito", async () => {
    const row = await prisma.socialAuthTicket.create({ data: ticket() });
    expect(row.purpose).toBe("reauth");
  });

  it("reauth sem usuário, acima de 10 min, com contexto ou código é recusado", async () => {
    await rejects(
      prisma.socialAuthTicket.create({ data: ticket({ userId: null }) }),
    );
    const now = new Date();
    await rejects(
      prisma.socialAuthTicket.create({
        data: ticket({
          createdAt: now,
          expiresAt: new Date(now.getTime() + 11 * 60 * 1000),
        }),
      }),
    );
    await rejects(
      prisma.socialAuthTicket.create({
        data: ticket({
          signupContext: {
            v: 1,
            productKey: "erp_juridico",
            intent: "trial",
            ref: null,
          },
        }),
      }),
    );
    // Código sem o envio contado, ou mais de um envio: recusado.
    await rejects(
      prisma.socialAuthTicket.create({
        data: ticket({ codeHash: hex("123456") }),
      }),
    );
    await rejects(
      prisma.socialAuthTicket.create({
        data: ticket({ codeHash: hex("123456"), codeSends: 2 }),
      }),
    );
    await rejects(
      prisma.socialAuthTicket.create({
        data: ticket({ signupEmail: "pessoa@exemplo.test" }),
      }),
    );
  });

  it("reauth com o código do e-mail (um envio) é aceito; login e link continuam sem código", async () => {
    const row = await prisma.socialAuthTicket.create({
      data: ticket({ codeHash: hex("123456"), codeSends: 1 }),
    });
    expect(row.codeSends).toBe(1);
    for (const purpose of ["login", "link"]) {
      await rejects(
        prisma.socialAuthTicket.create({
          data: ticket({ purpose, codeHash: hex("123456"), codeSends: 1 }),
        }),
      );
    }
  });

  it("finalidade fora da lista continua recusada", async () => {
    await rejects(
      prisma.socialAuthTicket.create({ data: ticket({ purpose: "admin" }) }),
    );
  });
});
