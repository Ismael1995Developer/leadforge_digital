/**
 * Redefinir a senha derruba as sessões abertas antes (Postgres real).
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// Cifra do segredo TOTP nos testes de 2FA (valor fictício, só de teste).
process.env.AUTH_SECRET ||= "teste-local-auth-secret";
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));

import { NextRequest } from "next/server";
import { authenticator } from "otplib";
import { encryptTotpSecret, hashBackupCodes } from "@backend/lib/2fa/service";
import { prisma } from "@backend/lib/prisma";
import { createResetToken } from "@backend/lib/auth/reset";
import { revalidateSessionToken } from "@backend/lib/auth/session-claims";
import { sendEmail } from "@backend/lib/email/sender";
import { POST } from "./route";

const ids: string[] = [];

afterEach(async () => {
  const gone = ids.splice(0);
  await prisma.rateLimitBucket.deleteMany({
    where: { key: { in: gone.map((id) => `reset-2fa:${id}`) } },
  });
  await prisma.user.deleteMany({ where: { id: { in: gone } } });
});

const postWith = (body: Record<string, unknown>) =>
  POST(
    new NextRequest("http://localhost/api/auth/redefinir", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

const post = (token: string) =>
  POST(
    new NextRequest("http://localhost/api/auth/redefinir", {
      method: "POST",
      body: JSON.stringify({ token, password: "senha-nova-123" }),
    }),
  );

describe("POST /api/auth/redefinir", () => {
  it("um pedido novo invalida o link anterior", async () => {
    const u = await prisma.user.create({
      data: {
        email: `${randomUUID()}@reset.test`,
        password: "antiga",
        name: "Reset",
        role: "colaborador",
      },
    });
    ids.push(u.id);
    const primeiro = await createResetToken(u.id);
    const segundo = await createResetToken(u.id);
    expect((await post(primeiro)).status).toBe(400);
    expect((await post(segundo)).status).toBe(200);
  });

  it("reset invalida a sessão antiga e o link só serve uma vez", async () => {
    const u = await prisma.user.create({
      data: {
        email: `${randomUUID()}@reset.test`,
        password: "antiga",
        name: "Reset",
        role: "colaborador",
      },
    });
    ids.push(u.id);
    const sessaoAntiga = {
      id: u.id,
      iat: Math.floor(Date.now() / 1000) - 120,
      checkedAt: 0,
    };

    const token = await createResetToken(u.id);
    expect((await post(token)).status).toBe(200);
    expect((await post(token)).status).toBe(400);
    const aviso = vi.mocked(sendEmail).mock.calls.at(-1)?.[0];
    expect(aviso?.to).toBe(u.email);
    expect(JSON.stringify(aviso)).not.toContain(token);
    expect(JSON.stringify(aviso)).not.toContain("senha-nova-123");

    expect(await revalidateSessionToken(sessaoAntiga, Date.now())).toBeNull();
  });

  it("dois pedidos juntos não deixam dois links válidos", async () => {
    const u = await prisma.user.create({
      data: {
        email: `${randomUUID()}@reset.test`,
        password: "antiga",
        name: "Reset",
        role: "colaborador",
      },
    });
    ids.push(u.id);
    for (let i = 0; i < 4; i++) {
      const [a, b] = await Promise.all([
        createResetToken(u.id),
        createResetToken(u.id),
      ]);
      const status = [(await post(a)).status, (await post(b)).status].sort();
      expect(status).toEqual([200, 400]);
    }
  });

  it("senha curta e token desconhecido não trocam a senha", async () => {
    const u = await prisma.user.create({
      data: {
        email: `${randomUUID()}@reset.test`,
        password: "antiga",
        name: "Reset",
        role: "colaborador",
      },
    });
    ids.push(u.id);
    const token = await createResetToken(u.id);
    const curta = await POST(
      new NextRequest("http://localhost/api/auth/redefinir", {
        method: "POST",
        body: JSON.stringify({ token, password: "1234567" }),
      }),
    );
    expect(curta.status).toBe(400);
    const desconhecido = await post("f".repeat(32));
    expect(desconhecido.status).toBe(400);
    expect(await desconhecido.json()).toEqual({
      error: "Link inválido ou expirado. Solicite um novo.",
    });
    const depois = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(depois.password).toBe("antiga");
    expect(depois.sessionsValidFrom).toBeNull();
  });

  describe("Feature-076.6: o e-mail sozinho não passa por cima do 2FA", () => {
    async function withTwoFactor(opts: { social: boolean }) {
      const secret = authenticator.generateSecret();
      const u = await prisma.user.create({
        data: {
          email: `${randomUUID()}@reset.test`,
          password: opts.social ? null : "antiga",
          hasPassword: !opts.social,
          name: "Reset 2FA",
          role: "colaborador",
          twoFactorEnabled: true,
          twoFactorSecret: encryptTotpSecret(secret),
          twoFactorBackupCodes: await hashBackupCodes(["ABCD-2345"]),
        },
      });
      ids.push(u.id);
      return { u, secret };
    }

    it("sem código: pede o código, não gasta o link nem troca a senha", async () => {
      const { u, secret } = await withTwoFactor({ social: false });
      const token = await createResetToken(u.id);
      const sem = await postWith({ token, password: "senha-nova-123" });
      expect(sem.status).toBe(400);
      expect(await sem.json()).toMatchObject({ needsCode: true });
      const errado = await postWith({
        token,
        password: "senha-nova-123",
        code: "000000",
      });
      expect(errado.status).toBe(400);
      expect(await errado.json()).toMatchObject({ needsCode: true });
      const meio = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
      expect(meio.password).toBe("antiga");
      expect(meio.sessionsValidFrom).toBeNull();
      // O link continua valendo: com o TOTP, troca.
      const ok = await postWith({
        token,
        password: "senha-nova-123",
        code: authenticator.generate(secret),
      });
      expect(ok.status).toBe(200);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).password,
      ).not.toBe("antiga");
    });

    it("primeira senha de conta só social com 2FA: só com o código; backup gasto sai da lista", async () => {
      const { u } = await withTwoFactor({ social: true });
      const token = await createResetToken(u.id);
      expect(
        (await postWith({ token, password: "senha-nova-123" })).status,
      ).toBe(400);
      const semSenha = await prisma.user.findUniqueOrThrow({
        where: { id: u.id },
      });
      expect(semSenha.password).toBeNull();
      expect(semSenha.hasPassword).toBe(false);
      const ok = await postWith({
        token,
        password: "senha-nova-123",
        code: "ABCD-2345",
      });
      expect(ok.status).toBe(200);
      const depois = await prisma.user.findUniqueOrThrow({
        where: { id: u.id },
      });
      expect(depois.hasPassword).toBe(true);
      expect(depois.twoFactorEnabled).toBe(true);
      expect(depois.twoFactorBackupCodes).toEqual([]);
      // O mesmo backup num link novo não vale mais.
      const outro = await createResetToken(u.id);
      expect(
        (
          await postWith({
            token: outro,
            password: "senha-nova-123",
            code: "ABCD-2345",
          })
        ).status,
      ).toBe(400);
    });

    it("chute do código tem limite por conta", async () => {
      const { u } = await withTwoFactor({ social: false });
      const token = await createResetToken(u.id);
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        statuses.push(
          (
            await postWith({
              token,
              password: "senha-nova-123",
              code: "000000",
            })
          ).status,
        );
      }
      expect(statuses.slice(0, 5)).toEqual([400, 400, 400, 400, 400]);
      expect(statuses[5]).toBe(429);
    });
  });
});
