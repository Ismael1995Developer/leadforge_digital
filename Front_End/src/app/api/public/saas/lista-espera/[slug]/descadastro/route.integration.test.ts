/**
 * Descadastro público da lista de espera (Feature-055.2): resposta única
 * exista ou não a inscrição, dados pessoais apagados, cliente convertido
 * preservado, reinscrição com novo aceite e proteções da rota.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import "../../../../../../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../../../../../../test/guard-database";

requireTestDatabaseUrl();

let limitOk = true;
let turnstileOk = true;
vi.mock("@backend/lib/rate-limit-store", () => ({
  consumeSharedRateLimit: async () => ({ ok: limitOk, retryAfterSeconds: 1 }),
}));
vi.mock("@backend/lib/turnstile", () => ({
  verifyTurnstile: async () => turnstileOk,
}));

import { prisma } from "@backend/lib/prisma";
import { POST as subscribe } from "../route";
import { POST } from "./route";

const RUN = `wu${Date.now()}`;
const listIds: string[] = [];

async function list() {
  const l = await prisma.saasWaitlist.create({
    data: {
      productKey: "erp_juridico",
      slug: `${RUN}-${listIds.length}`,
      campaign: "x",
      title: "Lista",
      description: "d",
      purpose: "p",
      consentText: "c",
      status: "OPEN",
    },
  });
  listIds.push(l.id);
  return l;
}
const ctx = (slug: string) => ({ params: Promise.resolve({ slug }) });
const call = (fn: typeof POST, slug: string, body: unknown) =>
  fn(
    new NextRequest("http://lf.test/x", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    ctx(slug),
  );
const join = (slug: string, email: string) =>
  call(subscribe, slug, {
    name: "Maria Silva",
    email,
    consent: true,
    consentVersion: 1,
    interest: undefined,
  });

beforeEach(() => {
  limitOk = true;
  turnstileOk = true;
});

afterAll(async () => {
  await prisma.saasWaitlistEntry.deleteMany({
    where: { waitlistId: { in: listIds } },
  });
  await prisma.saasWaitlist.deleteMany({ where: { id: { in: listIds } } });
});

describe("descadastro da lista de espera (055.2)", () => {
  it("remove nome e interesse, guarda só o e-mail canônico e responde igual", async () => {
    const l = await list();
    await join(l.slug, "Maria.Silva@Exemplo.test");
    const real = await call(POST, l.slug, {
      email: "maria.silva@exemplo.test",
    });
    const inexistente = await call(POST, l.slug, {
      email: "ninguem@exemplo.test",
    });
    expect(real.status).toBe(200);
    expect(await real.json()).toEqual(await inexistente.json());
    const row = await prisma.saasWaitlistEntry.findFirstOrThrow({
      where: { waitlistId: l.id },
    });
    expect(row).toMatchObject({
      status: "UNSUBSCRIBED",
      name: "Removido",
      interest: null,
    });
    expect(row.email).toBe(row.emailCanonical);
    expect(row.unsubscribedAt).toBeInstanceOf(Date);
  });

  it("repetir o descadastro não muda nada; reinscrever com novo aceite reativa", async () => {
    const l = await list();
    await join(l.slug, "a@exemplo.test");
    await call(POST, l.slug, { email: "a@exemplo.test" });
    await call(POST, l.slug, { email: "a@exemplo.test" });
    expect(
      await prisma.saasWaitlistEntry.count({ where: { waitlistId: l.id } }),
    ).toBe(1);
    await join(l.slug, "a@exemplo.test");
    const row = await prisma.saasWaitlistEntry.findFirstOrThrow({
      where: { waitlistId: l.id },
    });
    expect(row).toMatchObject({ status: "SUBSCRIBED", name: "Maria Silva" });
    expect(row.unsubscribedAt).toBeNull();
  });

  it("quem já virou cliente (CONVERTED) não é mexido", async () => {
    const l = await list();
    await join(l.slug, "cliente@exemplo.test");
    await prisma.saasWaitlistEntry.updateMany({
      where: { waitlistId: l.id },
      data: { status: "CONVERTED" },
    });
    await call(POST, l.slug, { email: "cliente@exemplo.test" });
    const row = await prisma.saasWaitlistEntry.findFirstOrThrow({
      where: { waitlistId: l.id },
    });
    expect(row).toMatchObject({ status: "CONVERTED", name: "Maria Silva" });
  });

  it("outra lista não é afetada pelo descadastro", async () => {
    const a = await list();
    const b = await list();
    await join(a.slug, "x@exemplo.test");
    await join(b.slug, "x@exemplo.test");
    await call(POST, a.slug, { email: "x@exemplo.test" });
    const rowB = await prisma.saasWaitlistEntry.findFirstOrThrow({
      where: { waitlistId: b.id },
    });
    expect(rowB.status).toBe("SUBSCRIBED");
  });

  it("e-mail inválido, honeypot, Turnstile e limite", async () => {
    const l = await list();
    await join(l.slug, "h@exemplo.test");
    expect((await call(POST, l.slug, { email: "nao" })).status).toBe(400);
    expect(
      (await call(POST, l.slug, { email: "h@exemplo.test", extra: 1 })).status,
    ).toBe(400);
    const hp = await call(POST, l.slug, {
      email: "h@exemplo.test",
      website: "http://spam.test",
    });
    expect(hp.status).toBe(200);
    turnstileOk = false;
    expect((await call(POST, l.slug, { email: "h@exemplo.test" })).status).toBe(
      400,
    );
    turnstileOk = true;
    limitOk = false;
    expect((await call(POST, l.slug, { email: "h@exemplo.test" })).status).toBe(
      429,
    );
    const row = await prisma.saasWaitlistEntry.findFirstOrThrow({
      where: { waitlistId: l.id },
    });
    expect(row.status).toBe("SUBSCRIBED");
  });
});
