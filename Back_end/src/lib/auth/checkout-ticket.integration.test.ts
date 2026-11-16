/**
 * Feature-036 — ticket de uso único do checkout (PostgreSQL real, leadforge_test).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  CHECKOUT_TICKET_TTL_MS,
  canEnterWithCheckoutTicket,
  consumeCheckoutLoginTicket,
  issueCheckoutLoginTicket,
} from "./checkout-ticket";

requireTestDatabaseUrl();

let userId = "";
const NOW = new Date("2026-11-16T12:00:00.000Z");

beforeAll(async () => {
  userId = (
    await prisma.user.create({
      data: {
        email: `ticket-${randomUUID().slice(0, 8)}@exemplo.test`,
        password: "x",
        name: "Ticket",
        role: "colaborador",
        kind: "HUMAN",
      },
      select: { id: true },
    })
  ).id;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.$disconnect();
});

describe("ticket de uso único do checkout (Feature-036)", () => {
  it("vira o usuário uma vez só; o banco guarda só o hash", async () => {
    const token = await issueCheckoutLoginTicket(prisma, userId, NOW);
    expect(token.length).toBeGreaterThanOrEqual(40);
    const row = await prisma.checkoutLoginTicket.findFirstOrThrow({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
    expect(row.tokenHash).not.toBe(token);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await consumeCheckoutLoginTicket(prisma, token, NOW)).toBe(userId);
    expect(await consumeCheckoutLoginTicket(prisma, token, NOW)).toBeNull();
  });

  it("vencido, forjado ou vazio não entra", async () => {
    const token = await issueCheckoutLoginTicket(prisma, userId, NOW);
    const later = new Date(NOW.getTime() + CHECKOUT_TICKET_TTL_MS + 1);
    expect(await consumeCheckoutLoginTicket(prisma, token, later)).toBeNull();
    expect(
      await consumeCheckoutLoginTicket(prisma, "x".repeat(43), NOW),
    ).toBeNull();
    expect(await consumeCheckoutLoginTicket(prisma, "", NOW)).toBeNull();
    expect(await consumeCheckoutLoginTicket(prisma, undefined, NOW)).toBeNull();
  });

  it("duas tentativas ao mesmo tempo: só uma vence", async () => {
    const token = await issueCheckoutLoginTicket(prisma, userId, NOW);
    const results = await Promise.all([
      consumeCheckoutLoginTicket(prisma, token, NOW),
      consumeCheckoutLoginTicket(prisma, token, NOW),
    ]);
    expect(results.filter((r) => r === userId)).toHaveLength(1);
  });

  it("só conta ativa, humana, com e-mail confirmado, sem 2FA e que não é Master", () => {
    const ok = {
      active: true,
      kind: "HUMAN",
      emailVerifiedAt: NOW,
      twoFactorEnabled: false,
      isMasterAdmin: false,
    };
    expect(canEnterWithCheckoutTicket(ok)).toBe(true);
    expect(canEnterWithCheckoutTicket({ ...ok, active: false })).toBe(false);
    expect(canEnterWithCheckoutTicket({ ...ok, kind: "AI" })).toBe(false);
    expect(canEnterWithCheckoutTicket({ ...ok, emailVerifiedAt: null })).toBe(
      false,
    );
    expect(canEnterWithCheckoutTicket({ ...ok, twoFactorEnabled: true })).toBe(
      false,
    );
    expect(canEnterWithCheckoutTicket({ ...ok, isMasterAdmin: true })).toBe(
      false,
    );
  });
});
