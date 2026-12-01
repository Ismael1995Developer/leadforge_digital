/**
 * Feature-033.C1: o código é conferido pelo vínculo do servidor (cookie de
 * cadastro pendente), não pelo e-mail guardado na aba. Com duas abas abertas, o
 * código digitado na aba "errada" confirma a conta certa.
 */
import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { prisma } from "@backend/lib/prisma";
import { createEmailVerificationCode } from "@backend/lib/auth/email-verification-code";
import {
  PENDING_VERIFY_COOKIE,
  signPendingVerify,
} from "@backend/lib/auth/pending-verify-cookie";
import { POST } from "./route";

const ids: string[] = [];
// SEC-009: restaura o contrato do proxy do setup (não vaza para outro arquivo).
const previousTrustedProxy = process.env.TRUSTED_PROXY;

beforeEach(() => {
  process.env.AUTH_SECRET ||= "segredo-de-teste-nao-real";
  process.env.TRUSTED_PROXY = "cloudflare";
});

afterEach(async () => {
  if (previousTrustedProxy === undefined) delete process.env.TRUSTED_PROXY;
  else process.env.TRUSTED_PROXY = previousTrustedProxy;
  await prisma.emailVerificationCode.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.emailVerificationToken.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.user.deleteMany({ where: { id: { in: ids.splice(0) } } });
});

async function pending() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@codigo.test`,
      password: "x",
      name: "Pendente",
      role: "colaborador",
      emailVerifiedAt: null,
    },
  });
  ids.push(user.id);
  return user;
}

function post(body: unknown, cookie?: string) {
  return POST(
    new NextRequest("http://localhost/api/auth/verificar-email/codigo", {
      method: "POST",
      headers: {
        "x-real-ip": `198.51.100.${Math.floor(Math.random() * 250)}`,
        "content-type": "application/json",
        ...(cookie ? { cookie: `${PENDING_VERIFY_COOKIE}=${cookie}` } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /api/auth/verificar-email/codigo com cookie de cadastro pendente", () => {
  it("confirma pelo cookie mesmo com o e-mail de outra aba no corpo", async () => {
    const user = await pending();
    const code = (await createEmailVerificationCode(user.id))!;
    const res = await post(
      { email: "outra-aba@codigo.test", code },
      signPendingVerify(user.id)!,
    );
    expect(res.status).toBe(200);
    const saved = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(saved.emailVerifiedAt).not.toBeNull();
  });

  it("confirma só com o código, sem e-mail no corpo", async () => {
    const user = await pending();
    const code = (await createEmailVerificationCode(user.id))!;
    const res = await post({ code }, signPendingVerify(user.id)!);
    expect(res.status).toBe(200);
  });

  it("sem cookie e sem e-mail: recusa genérica", async () => {
    const user = await pending();
    const code = (await createEmailVerificationCode(user.id))!;
    const res = await post({ code });
    expect(res.status).toBe(400);
    const saved = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(saved.emailVerifiedAt).toBeNull();
  });

  it("cookie adulterado não vale: cai no caminho por e-mail", async () => {
    const user = await pending();
    const code = (await createEmailVerificationCode(user.id))!;
    const res = await post({ code }, `${signPendingVerify(user.id)!}x`);
    expect(res.status).toBe(400);
  });

  it("código errado com cookie válido responde igual ao de sempre", async () => {
    const user = await pending();
    await createEmailVerificationCode(user.id);
    const res = await post({ code: "000000" }, signPendingVerify(user.id)!);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Código inválido");
  });
});
