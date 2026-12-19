/**
 * Feature-076.4 — ticket do login social, camada por camada, no banco de
 * teste. A leitura (`peekSocialTicket`) e o consumo (`consumeSocialTicket`)
 * conferem as mesmas amarras de propósito (defesa em profundidade); aqui cada
 * uma é provada SOZINHA, porque no fluxo completo uma cobre a outra.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/auth/social/ticket.integration.test.ts --maxWorkers=1
 */

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../../test/guard-database";
import type { SocialIdentity } from "./claims";
import {
  SOCIAL_TICKET_RETENTION_MS,
  consumeSocialTicket,
  issueSocialTicket,
  newSocialSecret,
  peekSocialTicket,
  purgeSocialTickets,
  socialSecretHash,
  type SocialTicketPurpose,
} from "./ticket";

requireTestDatabaseUrl();

const RUN = `t764t${Date.now()}`;
let userId = "";

function identity(
  subject = `${RUN}-${randomUUID().slice(0, 8)}`,
): SocialIdentity {
  return {
    provider: "google",
    issuer: "https://accounts.google.com",
    subject,
    email: null,
    emailOwnershipProven: false,
    name: null,
    microsoftAccountType: null,
  };
}

async function issue(purpose: SocialTicketPurpose = "login", now?: Date) {
  const binding = newSocialSecret();
  const token = await issueSocialTicket(prisma, {
    purpose,
    userId: purpose === "signup" ? null : userId,
    identity: identity(),
    browserBinding: binding,
    now,
  });
  return { token, binding, tokenHash: socialSecretHash(token) };
}

beforeAll(async () => {
  userId = (
    await prisma.user.create({
      data: {
        email: `${RUN}@exemplo.test`,
        password: "x",
        name: "Ticket",
        role: "admin",
      },
    })
  ).id;
});

afterAll(async () => {
  await prisma.socialAuthTicket.deleteMany({
    where: { subject: { startsWith: RUN } },
  });
  await prisma.user.deleteMany({ where: { id: userId } });
});

describe("076.4 peekSocialTicket (sozinho)", () => {
  it("vale só com o mesmo navegador, a mesma finalidade, livre e no prazo", async () => {
    const t = await issue();
    const ok = await peekSocialTicket(prisma, {
      token: t.token,
      browserBinding: t.binding,
      purpose: "login",
    });
    expect(ok).toMatchObject({ ok: true, ticket: { userId } });

    expect(
      await peekSocialTicket(prisma, {
        token: t.token,
        browserBinding: newSocialSecret(),
        purpose: "login",
      }),
    ).toEqual({ ok: false, reason: "browser" });
    expect(
      await peekSocialTicket(prisma, {
        token: t.token,
        browserBinding: t.binding,
        purpose: "link",
      }),
    ).toEqual({ ok: false, reason: "purpose" });
    expect(
      await peekSocialTicket(prisma, {
        token: t.token,
        browserBinding: t.binding,
        purpose: "login",
        now: new Date(Date.now() + 6 * 60 * 1000),
      }),
    ).toEqual({ ok: false, reason: "expired" });

    await prisma.socialAuthTicket.update({
      where: { tokenHash: t.tokenHash },
      data: { usedAt: new Date() },
    });
    expect(
      await peekSocialTicket(prisma, {
        token: t.token,
        browserBinding: t.binding,
        purpose: "login",
      }),
    ).toEqual({ ok: false, reason: "used" });
  });

  it("valor fora do formato ou desconhecido não consulta nada útil", async () => {
    for (const token of [undefined, "", "curto", "x".repeat(43) + "!"]) {
      expect(
        await peekSocialTicket(prisma, {
          token,
          browserBinding: newSocialSecret(),
          purpose: "login",
        }),
      ).toEqual({ ok: false, reason: "missing" });
    }
    expect(
      await peekSocialTicket(prisma, {
        token: newSocialSecret(),
        browserBinding: newSocialSecret(),
        purpose: "login",
      }),
    ).toEqual({ ok: false, reason: "unknown" });
  });
});

describe("076.4 consumeSocialTicket (sozinho)", () => {
  it("recusa outro navegador, outra finalidade e vencido; não consome nesses casos", async () => {
    const t = await issue();
    expect(
      await consumeSocialTicket(prisma, {
        tokenHash: t.tokenHash,
        browserBinding: newSocialSecret(),
        purpose: "login",
      }),
    ).toBe(false);
    expect(
      await consumeSocialTicket(prisma, {
        tokenHash: t.tokenHash,
        browserBinding: t.binding,
        purpose: "signup",
      }),
    ).toBe(false);
    expect(
      await consumeSocialTicket(prisma, {
        tokenHash: t.tokenHash,
        browserBinding: t.binding,
        purpose: "login",
        now: new Date(Date.now() + 6 * 60 * 1000),
      }),
    ).toBe(false);
    const row = await prisma.socialAuthTicket.findUniqueOrThrow({
      where: { tokenHash: t.tokenHash },
    });
    expect(row.usedAt).toBeNull();
  });

  it("uso único: o segundo consumo falha", async () => {
    const t = await issue();
    const input = {
      tokenHash: t.tokenHash,
      browserBinding: t.binding,
      purpose: "login" as const,
    };
    expect(await consumeSocialTicket(prisma, input)).toBe(true);
    expect(await consumeSocialTicket(prisma, input)).toBe(false);
  });

  it("10 consumos simultâneos: exatamente um vence", async () => {
    const t = await issue();
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        consumeSocialTicket(prisma, {
          tokenHash: t.tokenHash,
          browserBinding: t.binding,
          purpose: "login",
        }),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe("076.4 gravação e retenção", () => {
  it("só hashes no banco; prazo de 5 min; vínculo fora do formato recusa", async () => {
    const t = await issue();
    const row = await prisma.socialAuthTicket.findUniqueOrThrow({
      where: { tokenHash: t.tokenHash },
    });
    expect(row.browserBindingHash).toBe(socialSecretHash(t.binding));
    expect(JSON.stringify(row)).not.toContain(t.token);
    expect(JSON.stringify(row)).not.toContain(t.binding);
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(300_000);
    await expect(
      issueSocialTicket(prisma, {
        purpose: "login",
        userId,
        identity: identity(),
        browserBinding: "fraco",
      }),
    ).rejects.toThrow("vínculo do navegador inválido");
  });

  it("o banco recusa login sem usuário e cadastro com usuário", async () => {
    const base = {
      tokenHash: socialSecretHash(newSocialSecret()),
      provider: "google",
      issuer: "https://accounts.google.com",
      subject: `${RUN}-chk`,
      browserBindingHash: socialSecretHash(newSocialSecret()),
      expiresAt: new Date(Date.now() + 60_000),
    };
    await expect(
      prisma.socialAuthTicket.create({
        data: { ...base, purpose: "login", userId: null },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.socialAuthTicket.create({
        data: {
          ...base,
          tokenHash: socialSecretHash(newSocialSecret()),
          purpose: "signup",
          userId,
        },
      }),
    ).rejects.toThrow();
  });

  it("limpeza apaga só o que venceu há mais de 24 h e é idempotente", async () => {
    const oldAt = new Date(
      Date.now() - SOCIAL_TICKET_RETENTION_MS - 60 * 60_000,
    );
    const old = await issue("login", oldAt);
    const fresh = await issue();
    const first = await purgeSocialTickets(prisma);
    expect(first.removidos).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.socialAuthTicket.findUnique({
        where: { tokenHash: old.tokenHash },
      }),
    ).toBeNull();
    expect(
      await prisma.socialAuthTicket.findUnique({
        where: { tokenHash: fresh.tokenHash },
      }),
    ).not.toBeNull();
    expect(await purgeSocialTickets(prisma)).toEqual({ removidos: 0 });
  });
});
