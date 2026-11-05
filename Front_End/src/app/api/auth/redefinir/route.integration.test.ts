/**
 * Redefinir a senha derruba as sessões abertas antes (Postgres real).
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));

import { NextRequest } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { createResetToken } from "@backend/lib/auth/reset";
import { revalidateSessionToken } from "@backend/lib/auth/session-claims";
import { sendEmail } from "@backend/lib/email/sender";
import { POST } from "./route";

const ids: string[] = [];

afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: { in: ids.splice(0) } } });
});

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
});
