/**
 * Comunicados ao cliente (Feature-053.2) no banco real: público por produto e
 * organização, janela (agendado só aparece na hora, vencido some), job
 * idempotente, cancelamento e regras de edição.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Nenhum e-mail real (trava de SMTP).
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));

import { sendEmail } from "@backend/lib/email/sender";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import { enableLedgerCleanup } from "../saas-billing/ledger-test-support";
import {
  broadcastCreateSchema,
  broadcastState,
  cancelBroadcast,
  createBroadcast,
  deleteBroadcast,
  materializeBroadcasts,
  publishBroadcast,
  updateBroadcast,
} from "./broadcast";
import { countUnread, listNotifications } from "./repository";

const RUN = `bc${Date.now()}`;
const ME = "lf:user-a";
const q = { archived: false, limit: 30 } as const;
const orgIds: string[] = [];
const createdProductIds: string[] = [];
const versionByProduct = new Map<string, string>();
const productByKey = new Map<string, string>();
const broadcastIds: string[] = [];

async function ensureProduct(key: string) {
  let p = await prisma.saasProduct.findUnique({ where: { key } });
  if (!p) {
    p = await prisma.saasProduct.create({
      data: { key, name: `${RUN}-${key}` },
    });
    createdProductIds.push(p.id);
  }
  let v = await prisma.saasOfferVersion.findFirst({
    where: { productId: p.id },
  });
  if (!v) {
    v = await prisma.saasOfferVersion.create({
      data: {
        productId: p.id,
        versionNumber: 1,
        limitsApproved: true,
        publishedAt: new Date(),
        snapshot: { packages: {}, modules: {} },
      },
    });
  }
  productByKey.set(key, p.id);
  versionByProduct.set(key, v.id);
}

async function org(products: string[]) {
  const o = await prisma.saasOrganization.create({
    data: { name: `org ${RUN}` },
  });
  orgIds.push(o.id);
  for (const key of products) {
    await prisma.saasOrganizationProduct.create({
      data: {
        organizationId: o.id,
        productId: productByKey.get(key)!,
        offerVersionId: versionByProduct.get(key)!,
      },
    });
  }
  return o.id;
}

function input(over: Record<string, unknown> = {}) {
  return broadcastCreateSchema.parse({
    kind: "NOTICE",
    category: "SYSTEM",
    title: `Aviso ${RUN}`,
    body: "Texto",
    startsAt: new Date("2020-01-01T00:00:00Z"),
    ...over,
  });
}

async function published(over: Record<string, unknown> = {}) {
  const { id } = await createBroadcast(prisma, input(over), "u1");
  broadcastIds.push(id);
  await publishBroadcast(prisma, id, "u1");
  return id;
}

beforeAll(async () => {
  await ensureProduct("leadforge_flow");
  await ensureProduct("erp_juridico");
});

afterAll(async () => {
  // Vínculo organização × produto é imutável por gatilho; o desvio é só de teste.
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    const notifs = await tx.saasClientNotification.findMany({
      where: { organizationId: { in: orgIds } },
      select: { id: true },
    });
    await tx.saasClientNotificationState.deleteMany({
      where: { notificationId: { in: notifs.map((n) => n.id) } },
    });
    await tx.saasClientNotification.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await tx.saasOrganizationProduct.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await tx.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
    await tx.saasBroadcast.deleteMany({ where: { id: { in: broadcastIds } } });
    for (const id of createdProductIds) {
      await tx.saasOfferVersion.deleteMany({ where: { productId: id } });
      await tx.saasProduct.delete({ where: { id } });
    }
  });
});

describe("comunicados (053.2)", () => {
  it("estado derivado das datas e do status", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const d = (s: string) => new Date(s);
    const st = (status: string, a: string, b: string | null) =>
      broadcastState({ status, startsAt: d(a), endsAt: b ? d(b) : null }, now);
    expect(st("DRAFT", "2026-12-01", null)).toBe("DRAFT");
    expect(st("PUBLISHED", "2026-12-11", null)).toBe("SCHEDULED");
    expect(st("PUBLISHED", "2026-12-01", "2026-12-09")).toBe("ENDED");
    expect(st("PUBLISHED", "2026-12-01", null)).toBe("LIVE");
    expect(st("CANCELED", "2026-12-01", null)).toBe("CANCELED");
  });

  it("recusa link de outro produto e fim antes do início", () => {
    const base = {
      kind: "NOTICE",
      category: "SYSTEM",
      title: "T",
      body: "B",
      startsAt: new Date("2026-12-01"),
    };
    expect(
      broadcastCreateSchema.safeParse({
        ...base,
        products: ["leadforge_flow"],
        href: "/painel/clientes",
      }).success,
    ).toBe(false);
    expect(
      broadcastCreateSchema.safeParse({
        ...base,
        startsAt: new Date("2026-12-02"),
        endsAt: new Date("2026-12-01"),
      }).success,
    ).toBe(false);
  });

  it("entrega só ao público (produto e organização) e repetir não duplica", async () => {
    const soFlow = await org(["leadforge_flow"]);
    const soLegis = await org(["erp_juridico"]);
    const alvo = await org(["leadforge_flow", "erp_juridico"]);
    const id = await published({
      products: ["leadforge_flow"],
      organizationIds: [soFlow, soLegis],
      href: "/flow/ajuda",
    });
    await materializeBroadcasts(prisma);
    expect(
      await prisma.saasClientNotification.count({
        where: { dedupKey: { startsWith: `broadcast:${id}:` } },
      }),
    ).toBe(1);
    const r2 = await materializeBroadcasts(prisma);
    expect(r2.created).toBe(0);
    expect(await countUnread(prisma, soFlow, ME)).toBe(1);
    expect(await countUnread(prisma, soLegis, ME)).toBe(0);
    expect(await countUnread(prisma, alvo, ME)).toBe(0);
    const [n] = await listNotifications(prisma, soFlow, ME, q);
    expect(n?.href).toBe("/flow/ajuda");
    await cancelBroadcast(prisma, id, "u1");
  });

  it("pacote que a organização não tem não recebe", async () => {
    const a = await org(["leadforge_flow"]);
    const id = await published({
      organizationIds: [a],
      packages: ["__inexistente__"],
    });
    await materializeBroadcasts(prisma);
    expect(await countUnread(prisma, a, ME)).toBe(0);
    await cancelBroadcast(prisma, id, "u1");
  });

  it("agendado só aparece na hora; vencido não é entregue", async () => {
    const a = await org(["leadforge_flow"]);
    const futuro = new Date(Date.now() + 86_400_000);
    const id = await published({ organizationIds: [a], startsAt: futuro });
    await materializeBroadcasts(prisma);
    expect(await countUnread(prisma, a, ME)).toBe(0);
    expect(
      await countUnread(prisma, a, ME, new Date(futuro.getTime() + 1000)),
    ).toBe(1);
    await cancelBroadcast(prisma, id, "u1");

    const b = await org(["leadforge_flow"]);
    const velho = await prisma.saasBroadcast.create({
      data: {
        kind: "NOTICE",
        category: "SYSTEM",
        title: "Velho",
        body: "x",
        organizationIds: [b],
        startsAt: new Date("2020-01-01T00:00:00Z"),
        endsAt: new Date("2020-01-02T00:00:00Z"),
        status: "PUBLISHED",
      },
    });
    broadcastIds.push(velho.id);
    await materializeBroadcasts(prisma);
    expect(await countUnread(prisma, b, ME)).toBe(0);
  });

  it("cancelar tira da lista e do contador; só rascunho edita e exclui", async () => {
    const a = await org(["leadforge_flow"]);
    const id = await published({ organizationIds: [a] });
    await materializeBroadcasts(prisma);
    expect(await countUnread(prisma, a, ME)).toBe(1);
    await expect(
      updateBroadcast(prisma, id, { title: "Outro" }, "u1"),
    ).rejects.toThrow();
    await expect(deleteBroadcast(prisma, id, "u1")).rejects.toThrow();
    await cancelBroadcast(prisma, id, "u1");
    expect(await countUnread(prisma, a, ME)).toBe(0);
    await expect(cancelBroadcast(prisma, id, "u1")).rejects.toThrow();

    const { id: rascunho } = await createBroadcast(prisma, input(), "u1");
    broadcastIds.push(rascunho);
    await updateBroadcast(prisma, rascunho, { title: "Novo título" }, "u1");
    await materializeBroadcasts(prisma);
    expect(
      await prisma.saasClientNotification.count({
        where: { dedupKey: { startsWith: `broadcast:${rascunho}:` } },
      }),
    ).toBe(0);
    await deleteBroadcast(prisma, rascunho, "u1");
  });
});

describe("comunicado por e-mail (058.3)", () => {
  it("sem a marca, nada sai por e-mail; com a marca e sem titular, também não", async () => {
    const send = sendEmail as unknown as ReturnType<typeof vi.fn>;
    send.mockClear();
    const a = await org(["leadforge_flow"]);
    const sem = await published({ organizationIds: [a] });
    const r1 = await materializeBroadcasts(prisma);
    expect(r1.emailed).toBe(0);
    await cancelBroadcast(prisma, sem, "u1");

    const b = await org(["leadforge_flow"]);
    const com = await published({ organizationIds: [b], sendEmail: true });
    const r2 = await materializeBroadcasts(prisma);
    // A notificação é criada; sem assinatura/titular não há para quem enviar.
    expect(r2.created).toBeGreaterThanOrEqual(1);
    expect(r2.emailed).toBe(0);
    expect(send).not.toHaveBeenCalled();
    await cancelBroadcast(prisma, com, "u1");
  });

  it("com e-mail e início no futuro, nada é entregue antes da hora", async () => {
    const a = await org(["leadforge_flow"]);
    const futuro = new Date(Date.now() + 86_400_000);
    const id = await published({
      organizationIds: [a],
      startsAt: futuro,
      sendEmail: true,
    });
    await materializeBroadcasts(prisma);
    expect(
      await prisma.saasClientNotification.count({
        where: { dedupKey: { startsWith: `broadcast:${id}:` } },
      }),
    ).toBe(0);
    await cancelBroadcast(prisma, id, "u1");
  });

  it("o rascunho guarda a marca e a edição preserva", async () => {
    const { id } = await createBroadcast(
      prisma,
      input({ sendEmail: true }),
      "u1",
    );
    broadcastIds.push(id);
    await updateBroadcast(prisma, id, { title: `Novo ${RUN}` }, "u1");
    const row = await prisma.saasBroadcast.findUniqueOrThrow({ where: { id } });
    expect(row.sendEmail).toBe(true);
  });
});
