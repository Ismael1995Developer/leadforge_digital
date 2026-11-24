/**
 * Ponte de notificações do LegisPro (Feature-053.4) no banco real: a
 * organização é a do slug autenticado; sujeito só `lp:`; notificação de outra
 * organização é 404; categorias obrigatórias não desligam.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import "../../../../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../../../../test/guard-database";

requireTestDatabaseUrl();

const orgBySlug = new Map<string, string>();

vi.mock("@backend/lib/saas-legispro-bridge/platform-auth", () => ({
  platformSecretValid: () => true,
}));
vi.mock("@backend/lib/saas-legispro-bridge/organization", () => ({
  legisproOrganizationForSlug: async (_db: unknown, slug: string | null) =>
    (slug && orgBySlug.get(slug)) || null,
}));
vi.mock("@backend/lib/rate-limit-store", () => ({
  consumeSharedRateLimit: async () => ({ ok: true }),
}));

import { prisma } from "@backend/lib/prisma";
import { notifyOrganization } from "@backend/lib/saas-client-notifications/notify";
import { GET, POST } from "./route";

const RUN = `lpn${Date.now()}`;
const ME = "lp:7";
const orgIds: string[] = [];

async function org(slug: string) {
  const o = await prisma.saasOrganization.create({
    data: { name: `org ${RUN}` },
  });
  orgIds.push(o.id);
  orgBySlug.set(slug, o.id);
  return o.id;
}

let seq = 0;
async function emit(
  organizationId: string,
  category: "FINANCIAL" | "SYSTEM" | "UPDATES" | "SUPPORT" = "FINANCIAL",
) {
  seq += 1;
  const r = await notifyOrganization(prisma, {
    organizationId,
    productKey: "erp_juridico",
    category,
    title: `Aviso ${seq}`,
    body: "Corpo",
    href: "/painel/clientes",
    dedupKey: `${RUN}:${seq}`,
  });
  return r.kind === "created" ? r.id : "";
}

const get = (slug: string, q: Record<string, string>) =>
  GET(
    new NextRequest(
      `http://lf.test/api/platform/legispro/notificacoes?${new URLSearchParams({
        tenantSlug: slug,
        ...q,
      })}`,
    ),
  );
const post = (slug: string, body: unknown) =>
  POST(
    new NextRequest(
      `http://lf.test/api/platform/legispro/notificacoes?tenantSlug=${slug}`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  );

beforeEach(() => {
  orgBySlug.clear();
});

afterAll(async () => {
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
});

describe("ponte de notificações do LegisPro (053.4)", () => {
  it("lista, conta e marca como lida só para o sujeito informado", async () => {
    const a = await org("org-a");
    const id = await emit(a);
    const lista = await (await get("org-a", { sujeito: ME })).json();
    expect(lista.items).toHaveLength(1);
    expect(lista.unread).toBe(1);
    expect(lista.items[0].href).toBe("/painel/clientes");

    const res = await post("org-a", { sujeito: ME, acao: "ler", id });
    expect(res.status).toBe(200);
    const cont = await (
      await get("org-a", { sujeito: ME, modo: "contagem" })
    ).json();
    expect(cont.unread).toBe(0);
    const outro = await (
      await get("org-a", { sujeito: "lp:8", modo: "contagem" })
    ).json();
    expect(outro.unread).toBe(1);
  });

  it("A × B: slug de uma organização não lê nem altera a de outra", async () => {
    const a = await org("org-a");
    const b = await org("org-b");
    const idA = await emit(a);
    await emit(b);
    const listaB = await (await get("org-b", { sujeito: ME })).json();
    expect(listaB.items).toHaveLength(1);
    expect(listaB.items.map((n: { id: string }) => n.id)).not.toContain(idA);
    const res = await post("org-b", { sujeito: ME, acao: "arquivar", id: idA });
    expect(res.status).toBe(404);
    expect(
      await prisma.saasClientNotificationState.count({
        where: { notificationId: idA },
      }),
    ).toBe(0);
  });

  it("slug desconhecido é 404 e sujeito do Flow ou inválido é recusado", async () => {
    await org("org-a");
    expect((await get("org-zzz", { sujeito: ME })).status).toBe(404);
    expect((await get("org-a", { sujeito: "lf:abc" })).status).toBe(400);
    expect((await get("org-a", {})).status).toBe(400);
    expect(
      (await post("org-a", { sujeito: "lf:abc", acao: "ler-todas" })).status,
    ).toBe(400);
    expect(
      (await post("org-a", { sujeito: ME, acao: "ler", id: "x", extra: 1 }))
        .status,
    ).toBe(400);
  });

  it("só Financeiro e Sistema chegam ao sino do LegisPro (decisão do dono)", async () => {
    const a = await org("org-a");
    await emit(a, "FINANCIAL");
    await emit(a, "SYSTEM");
    await emit(a, "UPDATES");
    await emit(a, "SUPPORT");
    const lista = await (await get("org-a", { sujeito: ME })).json();
    expect(
      lista.items.map((n: { category: string }) => n.category).sort(),
    ).toEqual(["FINANCIAL", "SYSTEM"]);
    expect(lista.unread).toBe(2);
    const filtrada = await (
      await get("org-a", { sujeito: ME, categoria: "UPDATES" })
    ).json();
    expect(filtrada.items).toHaveLength(0);
    const todas = await (
      await post("org-a", { sujeito: ME, acao: "ler-todas" })
    ).json();
    expect(todas.marked).toBe(2);
    // As de fora do escopo continuam pendentes para quem as vê em outro lugar.
    expect(
      await prisma.saasClientNotificationState.count({
        where: { subjectKey: ME, notification: { organizationId: a } },
      }),
    ).toBe(2);
  });

  it("preferências: só as duas categorias, ambas obrigatórias", async () => {
    await org("org-a");
    const prefs = await (
      await get("org-a", { sujeito: ME, modo: "preferencias" })
    ).json();
    expect(
      prefs.items.map((p: { category: string; locked: boolean }) => [
        p.category,
        p.locked,
      ]),
    ).toEqual([
      ["SYSTEM", true],
      ["FINANCIAL", true],
    ]);
    for (const category of ["SYSTEM", "PROMOTIONS"]) {
      const res = await post("org-a", {
        sujeito: ME,
        acao: "preferencia",
        preferencia: { category, enabled: false },
      });
      expect(res.status).toBe(400);
    }
  });
});
