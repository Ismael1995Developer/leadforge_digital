import { randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { hashBackupCodes } from "@backend/lib/2fa/service";
import { sendEmail } from "@backend/lib/email/sender";
import { POST } from "./route";

const ids: string[] = [];
// Feature-076.6: a rota recusa o que não vem como JSON da mesma origem (CSRF).
const SAME_ORIGIN = {
  "content-type": "application/json",
  origin: "http://localhost:3000",
  "sec-fetch-site": "same-origin",
};

afterEach(async () => {
  await prisma.userActivityEvent.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.user.deleteMany({ where: { id: { in: ids.splice(0) } } });
});

describe("POST /api/painel/conta/2fa/disable", () => {
  it("senha sozinha não desliga; senha e backup desligam e o aviso não leva o código", async () => {
    const senha = "senha-conta-123";
    const backup = "ABCD-2345";
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@dois-fatores.test`,
        password: await bcrypt.hash(senha, 10),
        name: "Dois Fatores",
        role: "admin",
        isMasterAdmin: true,
        twoFactorEnabled: true,
        twoFactorBackupCodes: await hashBackupCodes([backup]),
      },
    });
    ids.push(user.id);
    vi.mocked(auth).mockResolvedValue({
      user: { id: user.id, role: "admin", tenantId: "tenant-teste" },
    } as never);

    const chamar = (body: unknown) =>
      POST(
        new NextRequest("http://localhost/api/painel/conta/2fa/disable", {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify(body),
        }),
      );

    expect((await chamar({ password: senha })).status).toBe(400);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .twoFactorEnabled,
    ).toBe(true);

    expect((await chamar({ password: senha, code: backup })).status).toBe(200);
    const depois = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(depois.twoFactorEnabled).toBe(false);
    expect(depois.twoFactorBackupCodes).toEqual([]);
    const aviso = JSON.stringify(vi.mocked(sendEmail).mock.calls.at(-1)?.[0]);
    expect(aviso).not.toContain(backup);
    expect(aviso).not.toContain(senha);

    expect((await chamar({ password: senha, code: backup })).status).toBe(400);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .twoFactorEnabled,
    ).toBe(false);
  });

  it("a nona tentativa do mesmo usuário responde 429 e o fator continua", async () => {
    const senha = "senha-conta-123";
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@dois-fatores.test`,
        password: await bcrypt.hash(senha, 10),
        name: "Limite",
        role: "admin",
        twoFactorEnabled: true,
        twoFactorBackupCodes: await hashBackupCodes(["ZZZZ-9999"]),
      },
    });
    ids.push(user.id);
    vi.mocked(auth).mockResolvedValue({
      user: { id: user.id, role: "admin", tenantId: "tenant-teste" },
    } as never);

    const chamar = () =>
      POST(
        new NextRequest("http://localhost/api/painel/conta/2fa/disable", {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ password: "errada-123", code: "000000" }),
        }),
      );

    for (let i = 0; i < 8; i++) expect((await chamar()).status).toBe(400);
    expect((await chamar()).status).toBe(429);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .twoFactorEnabled,
    ).toBe(true);
  });

  it("076.6: pedido de outro site é recusado antes de tudo e o fator continua", async () => {
    const senha = "senha-conta-123";
    const backup = "QRST-5678";
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@dois-fatores.test`,
        password: await bcrypt.hash(senha, 10),
        name: "Cross-site",
        role: "admin",
        twoFactorEnabled: true,
        twoFactorBackupCodes: await hashBackupCodes([backup]),
      },
    });
    ids.push(user.id);
    vi.mocked(auth).mockResolvedValue({
      user: { id: user.id, role: "admin", tenantId: "tenant-teste" },
    } as never);
    for (const headers of [
      {
        "content-type": "application/json",
        origin: "https://atacante.example",
        "sec-fetch-site": "cross-site",
      },
      {
        "content-type": "text/plain",
        origin: "http://localhost:3000",
        "sec-fetch-site": "same-origin",
      },
    ]) {
      const res = await POST(
        new NextRequest("http://localhost/api/painel/conta/2fa/disable", {
          method: "POST",
          headers,
          body: JSON.stringify({ password: senha, code: backup }),
        }),
      );
      expect(res.status).toBe(403);
    }
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .twoFactorEnabled,
    ).toBe(true);
  });
});
