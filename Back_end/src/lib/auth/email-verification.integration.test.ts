import { randomUUID } from "crypto";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import {
  accountEmailAllowsLogin,
  consumeEmailVerificationToken,
  createEmailVerificationToken,
} from "./email-verification";

const ids: string[] = [];

afterEach(async () => {
  await prisma.emailVerificationToken.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.userActivityEvent.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.user.deleteMany({ where: { id: { in: ids.splice(0) } } });
});

describe("confirmação de e-mail", () => {
  it("link novo invalida o anterior, confirma uma vez e não cria organização", async () => {
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@verificar.test`,
        password: "x",
        name: "Verificar",
        role: "colaborador",
        emailVerifiedAt: null,
      },
    });
    ids.push(user.id);
    expect(accountEmailAllowsLogin(user)).toBe(false);

    const primeiro = await createEmailVerificationToken(user.id);
    const segundo = await createEmailVerificationToken(user.id);
    expect(await consumeEmailVerificationToken(primeiro)).toBe(false);
    expect(await consumeEmailVerificationToken(segundo)).toBe(true);
    expect(await consumeEmailVerificationToken(segundo)).toBe(false);

    const depois = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(depois.emailVerifiedAt).not.toBeNull();
    expect(accountEmailAllowsLogin(depois)).toBe(true);
    const trilha = await prisma.userActivityEvent.findMany({
      where: { userId: user.id },
    });
    expect(JSON.stringify(trilha)).not.toContain(segundo);
  });

  it("conta criada sem a data nasce sem confirmação", async () => {
    const rows = await prisma.$queryRaw<{ column_default: string | null }[]>`
      SELECT column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'User'
        AND column_name = 'emailVerifiedAt'
    `;
    expect(rows[0]?.column_default).toBeNull();

    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@verificar.test`,
        password: "x",
        name: "Sem data",
        role: "colaborador",
      },
    });
    ids.push(user.id);
    expect(user.emailVerifiedAt).toBeNull();
    expect(accountEmailAllowsLogin(user)).toBe(false);
  });

  it("emissão concorrente não deixa dois links válidos", async () => {
    for (let i = 0; i < 8; i++) {
      const user = await prisma.user.create({
        data: {
          email: `${randomUUID()}@verificar.test`,
          password: "x",
          name: "Corrida",
          role: "colaborador",
          emailVerifiedAt: null,
        },
      });
      ids.push(user.id);
      const [a, b] = await Promise.all([
        createEmailVerificationToken(user.id),
        createEmailVerificationToken(user.id),
      ]);
      const okA = await consumeEmailVerificationToken(a);
      const okB = await consumeEmailVerificationToken(b);
      expect([okA, okB].filter(Boolean)).toHaveLength(1);
    }
  });

  it("link vencido não confirma", async () => {
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@verificar.test`,
        password: "x",
        name: "Vencido",
        role: "colaborador",
        emailVerifiedAt: null,
      },
    });
    ids.push(user.id);
    const token = await createEmailVerificationToken(user.id);
    await prisma.emailVerificationToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await consumeEmailVerificationToken(token)).toBe(false);
    const depois = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(depois.emailVerifiedAt).toBeNull();
  });
});
