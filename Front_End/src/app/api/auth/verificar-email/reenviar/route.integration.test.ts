/**
 * Reenvio do link de posse. A resposta não diz se o e-mail existe.
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { POST } from "./route";

const ids: string[] = [];

afterEach(async () => {
  await prisma.emailVerificationCode.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.emailVerificationToken.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.user.deleteMany({ where: { id: { in: ids.splice(0) } } });
  vi.mocked(sendEmail).mockClear();
});

function post(email: string, ip: string) {
  process.env.TRUSTED_PROXY = "cloudflare";
  process.env.NEXT_PUBLIC_BASE_URL = "https://leadforgedigital.com.br";
  return POST(
    new NextRequest("http://localhost/api/auth/verificar-email/reenviar", {
      method: "POST",
      headers: {
        "cf-connecting-ip": ip,
        "x-forwarded-for": "203.0.113.99",
        "content-type": "application/json",
      },
      body: JSON.stringify({ email }),
    }),
  );
}

describe("POST /api/auth/verificar-email/reenviar", () => {
  it("desconhecido e já confirmado devolvem o mesmo corpo e não enviam", async () => {
    const confirmado = await prisma.user.create({
      data: {
        email: `${randomUUID()}@reenvio.test`,
        password: "x",
        name: "Confirmado",
        role: "colaborador",
        emailVerifiedAt: new Date(),
      },
    });
    ids.push(confirmado.id);
    const ip = `198.51.100.${randomUUID().slice(0, 2)}`;
    const sumido = await post(`${randomUUID()}@reenvio.test`, `${ip}.1`);
    const ja = await post(confirmado.email, `${ip}.2`);
    expect(sumido.status).toBe(200);
    expect(ja.status).toBe(200);
    expect(await sumido.json()).toEqual({ ok: true });
    expect(await ja.json()).toEqual({ ok: true });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("conta pendente recebe um link e o banco guarda só o hash", async () => {
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@reenvio.test`,
        password: "x",
        name: "Pendente",
        role: "colaborador",
        emailVerifiedAt: null,
      },
    });
    ids.push(user.id);
    const res = await post(user.email, `203.0.113.${randomUUID().slice(0, 2)}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const html = String(vi.mocked(sendEmail).mock.calls[0]?.[0].html ?? "");
    expect(html).toContain(
      "https://leadforgedigital.com.br/verificar-email?token=",
    );
    expect(html).not.toContain("http://localhost");
    const token = html.match(/token=([a-f0-9]+)/)?.[1] ?? "";
    expect(token.length).toBeGreaterThan(20);
    const gravado = await prisma.emailVerificationToken.findFirstOrThrow({
      where: { userId: user.id, usedAt: null },
    });
    expect(gravado.tokenHash).not.toBe(token);
    expect(html).not.toContain(gravado.tokenHash);
  });

  it("sem AUTH_SECRET (CI) o link sai mesmo assim, sem código", async () => {
    const previous = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = "";
    try {
      const user = await prisma.user.create({
        data: {
          email: `${randomUUID()}@reenvio.test`,
          password: "x",
          name: "Sem segredo",
          role: "colaborador",
          emailVerifiedAt: null,
        },
      });
      ids.push(user.id);
      const res = await post(
        user.email,
        `203.0.113.${randomUUID().slice(0, 2)}`,
      );
      expect(res.status).toBe(200);
      expect(sendEmail).toHaveBeenCalledTimes(1);
      const html = String(vi.mocked(sendEmail).mock.calls[0]?.[0].html ?? "");
      expect(html).toContain("/verificar-email?token=");
      expect(html).not.toContain("Seu código de confirmação");
    } finally {
      if (previous === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = previous;
    }
  });

  it("a sexta chamada do mesmo IP responde 429", async () => {
    const ip = `203.0.113.${randomUUID().replace(/-/g, "").slice(0, 4)}`;
    const email = `${randomUUID()}@reenvio.test`;
    for (let i = 0; i < 5; i++) {
      expect((await post(email, ip)).status).toBe(200);
    }
    const bloqueio = await post(email, ip);
    expect(bloqueio.status).toBe(429);
    expect(await bloqueio.json()).toEqual({
      error: "Muitas tentativas. Tente novamente mais tarde.",
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
