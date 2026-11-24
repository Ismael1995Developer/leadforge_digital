/**
 * Lista de espera pública (Feature-055.1) no banco real: resposta idêntica
 * para e-mail novo e repetido, concorrência sem duplicar, aceite gravado,
 * honeypot, limite, lista fechada/cheia/rascunho e DTO mínimo.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import "../../../../../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../../../../../test/guard-database";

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
import { GET, POST } from "./route";

const RUN = `wl${Date.now()}`;
const listIds: string[] = [];
let n = 0;

async function list(over: Record<string, unknown> = {}) {
  n += 1;
  const l = await prisma.saasWaitlist.create({
    data: {
      productKey: "erp_juridico",
      slug: `${RUN}-${n}`,
      campaign: "Lançamento",
      title: "Módulo novo",
      description: "Em breve",
      purpose: "Avisar do lançamento",
      consentText: "Autorizo o contato sobre o lançamento.",
      interests: ["processos", "financeiro"],
      status: "OPEN",
      ...over,
    },
  });
  listIds.push(l.id);
  return l;
}

const ctx = (slug: string) => ({ params: Promise.resolve({ slug }) });
const post = (slug: string, body: unknown) =>
  POST(
    new NextRequest(`http://lf.test/api/public/saas/lista-espera/${slug}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    ctx(slug),
  );
const valid = (over: Record<string, unknown> = {}) => ({
  name: "Maria Silva",
  email: "maria@exemplo.test",
  consent: true,
  consentVersion: 1,
  ...over,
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

describe("lista de espera pública (055.1)", () => {
  it("inscreve, grava o aceite e repetir devolve a MESMA resposta sem nova linha", async () => {
    const l = await list();
    const r1 = await post(l.slug, valid({ interest: "processos" }));
    const r2 = await post(l.slug, valid({ email: "MARIA@exemplo.test " }));
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await r1.json()).toEqual(await r2.json());
    const rows = await prisma.saasWaitlistEntry.findMany({
      where: { waitlistId: l.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "SUBSCRIBED",
      consentVersion: 1,
      interest: "processos",
    });
    expect(rows[0]!.consentAt).toBeInstanceOf(Date);
  });

  it("dez inscrições simultâneas do mesmo e-mail viram uma linha", async () => {
    const l = await list();
    const res = await Promise.all(
      Array.from({ length: 10 }, () => post(l.slug, valid())),
    );
    expect(res.every((r) => r.status === 200)).toBe(true);
    expect(
      await prisma.saasWaitlistEntry.count({ where: { waitlistId: l.id } }),
    ).toBe(1);
  });

  it("Gmail com ponto e +etiqueta é a mesma pessoa", async () => {
    const l = await list();
    await post(l.slug, valid({ email: "a.b@gmail.com" }));
    await post(l.slug, valid({ email: "ab+lista@gmail.com" }));
    expect(
      await prisma.saasWaitlistEntry.count({ where: { waitlistId: l.id } }),
    ).toBe(1);
  });

  it("sem aceite, e-mail inválido ou campo extra: 400 e nada grava", async () => {
    const l = await list();
    for (const body of [
      valid({ consent: false }),
      valid({ email: "nao-e-email" }),
      valid({ admin: true }),
      valid({ name: "x" }),
    ]) {
      expect((await post(l.slug, body)).status).toBe(400);
    }
    expect(
      await prisma.saasWaitlistEntry.count({ where: { waitlistId: l.id } }),
    ).toBe(0);
  });

  it("honeypot preenchido finge sucesso sem gravar", async () => {
    const l = await list();
    const r = await post(l.slug, valid({ website: "http://spam.test" }));
    expect(r.status).toBe(200);
    expect(
      await prisma.saasWaitlistEntry.count({ where: { waitlistId: l.id } }),
    ).toBe(0);
  });

  it("Turnstile reprovado e limite estourado barram antes de gravar", async () => {
    const l = await list();
    turnstileOk = false;
    expect((await post(l.slug, valid())).status).toBe(400);
    turnstileOk = true;
    limitOk = false;
    expect((await post(l.slug, valid())).status).toBe(429);
    expect(
      await prisma.saasWaitlistEntry.count({ where: { waitlistId: l.id } }),
    ).toBe(0);
  });

  it("rascunho, fechada, cheia e inexistente respondem a mesma mensagem neutra", async () => {
    const draft = await list({ status: "DRAFT" });
    const closed = await list({ status: "CLOSED" });
    const full = await list({ capacity: 1 });
    await post(full.slug, valid({ email: "um@exemplo.test" }));
    const bodies = [];
    for (const slug of [draft.slug, closed.slug, full.slug, "nao-existe"]) {
      const r = await post(slug, valid({ email: "dois@exemplo.test" }));
      expect(r.status).toBe(409);
      bodies.push(await r.json());
    }
    expect(new Set(bodies.map((b) => b.error)).size).toBe(1);
    expect(
      await prisma.saasWaitlistEntry.count({ where: { waitlistId: full.id } }),
    ).toBe(1);
  });

  it("aceite de versão antiga e interesse fora da lista são recusados", async () => {
    const l = await list({ consentVersion: 2 });
    expect((await post(l.slug, valid({ consentVersion: 1 }))).status).toBe(409);
    expect(
      (await post(l.slug, valid({ consentVersion: 2, interest: "outro" })))
        .status,
    ).toBe(400);
    expect((await post(l.slug, valid({ consentVersion: 2 }))).status).toBe(200);
  });

  it("GET devolve só o DTO mínimo e 404 para rascunho e inexistente", async () => {
    const l = await list({ capacity: 50 });
    await post(l.slug, valid());
    const ok = await GET(
      new NextRequest(`http://lf.test/api/public/saas/lista-espera/${l.slug}`),
      ctx(l.slug),
    );
    const body = await ok.json();
    expect(Object.keys(body).sort()).toEqual([
      "consentText",
      "consentVersion",
      "ctaLabel",
      "description",
      "interests",
      "noindex",
      "open",
      "purpose",
      "title",
    ]);
    expect(JSON.stringify(body)).not.toContain("maria@");
    const draft = await list({ status: "DRAFT" });
    for (const slug of [draft.slug, "nao-existe", "SLUG INVALIDO"]) {
      const r = await GET(
        new NextRequest(`http://lf.test/api/public/saas/lista-espera/${slug}`),
        ctx(slug),
      );
      expect(r.status).toBe(404);
    }
  });
});
