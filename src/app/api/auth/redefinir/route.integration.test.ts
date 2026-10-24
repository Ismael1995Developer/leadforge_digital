/**
 * Redefinir a senha derruba as sessões abertas antes (Postgres real).
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { NextRequest } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { createResetToken } from "@backend/lib/auth/reset";
import { revalidateSessionToken } from "@backend/lib/auth/session-claims";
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

    expect(await revalidateSessionToken(sessaoAntiga, Date.now())).toBeNull();
  });
});
