/**
 * Feature-035 — entrega dos avisos de negócio do SaaS à equipe da agência,
 * contra PostgreSQL real (leadforge_test). O envio de e-mail é dublê.
 */
import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const sendEmail = vi.fn<
  (options: { to: string; senderProfile?: string }) => Promise<{
    success: boolean;
  }>
>(async () => ({ success: true }));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: (options: { to: string; senderProfile?: string }) =>
    sendEmail(options),
}));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { setNotificationPreference } from "../notificacoes/preferences";
import { notifySignupCompleted } from "./events";
import { listAgencySaasRecipients, notifySaasEvent } from "./notify";

requireTestDatabaseUrl();

const SFX = randomUUID().slice(0, 8);
const TENANT = `t035-${SFX}`;
const userIds: string[] = [];
let orgId = "";

async function user(
  label: string,
  opts: {
    kind?: "HUMAN" | "AI";
    active?: boolean;
    master?: boolean;
    owner?: boolean;
    email?: string[];
  } = {},
): Promise<string> {
  const row = await prisma.user.create({
    data: {
      email: `${label}-${SFX}@exemplo.test`,
      password: "x",
      name: `${label} ${SFX}`,
      role: "admin",
      kind: opts.kind ?? "HUMAN",
      active: opts.active ?? true,
      isMasterAdmin: opts.master ?? false,
      emailNotifications: opts.email ?? [],
    },
  });
  userIds.push(row.id);
  if (opts.owner) {
    await prisma.tenantMembership.create({
      data: { tenantId: TENANT, userId: row.id, role: "owner", active: true },
    });
  }
  return row.id;
}

let owner = "";
let ownerMaster = "";
let master = "";
let ai = "";
let inactive = "";
let member = "";

beforeAll(async () => {
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: `Agência ${SFX}`, active: true },
  });
  owner = await user("dono", { owner: true, email: ["saas.business"] });
  ownerMaster = await user("dono-master", { owner: true, master: true });
  master = await user("master", { master: true });
  ai = await user("ia", { owner: true, kind: "AI" });
  inactive = await user("inativo", { owner: true, active: false });
  member = await user("membro");
  await prisma.tenantMembership.create({
    data: { tenantId: TENANT, userId: member, role: "member", active: true },
  });
  orgId = (
    await prisma.saasOrganization.create({
      data: { name: `Escritório ${SFX}` },
      select: { id: true },
    })
  ).id;
});

beforeEach(() => {
  sendEmail.mockClear();
});

afterAll(async () => {
  await prisma.notification.deleteMany({ where: { tenantId: TENANT } });
  await prisma.userNotificationPreference.deleteMany({
    where: { tenantId: TENANT },
  });
  await prisma.tenantMembership.deleteMany({ where: { tenantId: TENANT } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({ where: { id: orgId } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
  await prisma.$disconnect();
});

const mine = (ids: string[]) => ids.filter((id) => userIds.includes(id));

describe("destinatários (decisão do dono: donos + Masters)", () => {
  it("donos humanos ativos + Masters, sem repetir; IA, inativo e membro fora", async () => {
    const recipients = await listAgencySaasRecipients(prisma, TENANT);
    const ids = mine(recipients.map((r) => r.userId));
    expect(ids.sort()).toEqual([owner, ownerMaster, master].sort());
    expect(ids).not.toContain(ai);
    expect(ids).not.toContain(inactive);
    expect(ids).not.toContain(member);
    expect(recipients.filter((r) => r.userId === ownerMaster)).toHaveLength(1);
  });
});

describe("notifySaasEvent", () => {
  const event = (base: string) => ({
    type: "saas.subscription_paid" as const,
    dedupBase: `saas:paid:${base}-${SFX}`,
    organizationId: orgId,
    title: `Pagamento recebido: Escritório ${SFX}`,
    message: "LegisPro · plano Basic · R$ 59,90. Assinatura em dia.",
  });

  it("cria uma por destinatário, com severidade e link por pessoa; repetir não duplica", async () => {
    await notifySaasEvent(prisma, event("a"), { tenantId: TENANT });
    await notifySaasEvent(prisma, event("a"), { tenantId: TENANT });
    const rows = await prisma.notification.findMany({
      where: {
        tenantId: TENANT,
        dedupKey: { startsWith: `saas:paid:a-${SFX}` },
      },
    });
    expect(mine(rows.map((r) => r.userId)).sort()).toEqual(
      [owner, ownerMaster, master].sort(),
    );
    expect(rows.filter((r) => r.userId === owner)).toHaveLength(1);
    const byUser = new Map(rows.map((r) => [r.userId, r]));
    expect(byUser.get(owner)!.metadata).toEqual({
      severity: "info",
      href: "/dashboard",
    });
    expect(byUser.get(master)!.metadata).toMatchObject({
      href: `/dashboard/saas/organizacoes/${orgId}`,
    });
    expect(byUser.get(owner)).toMatchObject({
      type: "saas.subscription_paid",
      entityType: "saas_organization",
      entityId: orgId,
      space: "marketing",
    });
    // sem dado pessoal no texto
    expect(byUser.get(owner)!.message).not.toMatch(/@|\d{3}\.\d{3}\.\d{3}/);
  });

  it("e-mail só para quem optou, uma vez por notificação", async () => {
    await notifySaasEvent(prisma, event("b"), { tenantId: TENANT });
    await notifySaasEvent(prisma, event("b"), { tenantId: TENANT });
    const destinos = sendEmail.mock.calls.map(
      (c) => (c[0] as { to: string }).to,
    );
    expect(destinos).toEqual([`dono-${SFX}@exemplo.test`]);
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({
      senderProfile: "NO_REPLY",
    });
  });

  it("preferência desligada: o usuário não recebe; os outros sim", async () => {
    await setNotificationPreference(TENANT, master, "saas", false);
    await notifySaasEvent(prisma, event("c"), { tenantId: TENANT });
    const rows = await prisma.notification.findMany({
      where: {
        tenantId: TENANT,
        dedupKey: { startsWith: `saas:paid:c-${SFX}` },
      },
    });
    expect(mine(rows.map((r) => r.userId))).not.toContain(master);
    expect(mine(rows.map((r) => r.userId))).toContain(owner);
    await setNotificationPreference(TENANT, master, "saas", true);
  });

  it("Pix pendente vem desligado por padrão", async () => {
    await notifySaasEvent(
      prisma,
      {
        ...event("d"),
        type: "saas.pix_pending",
        dedupBase: `saas:pix-pending:d-${SFX}`,
      },
      { tenantId: TENANT },
    );
    expect(
      await prisma.notification.count({
        where: {
          tenantId: TENANT,
          dedupKey: { startsWith: `saas:pix-pending:d-${SFX}` },
        },
      }),
    ).toBe(0);
  });

  it("falha interna nunca chega a quem chamou", async () => {
    const broken = {
      ...prisma,
      tenantMembership: {
        findMany: () => Promise.reject(new Error("banco fora")),
      },
    } as unknown as typeof prisma;
    await expect(
      notifySaasEvent(broken, event("e"), { tenantId: TENANT }),
    ).resolves.toEqual({ created: 0, emailed: 0 });
  });
});

describe("cadastro concluído", () => {
  it("vira um aviso por destinatário, mesmo chamado de novo", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", TENANT);
    try {
      await notifySignupCompleted(prisma, {
        organizationId: orgId,
        productKey: "erp_juridico",
      });
      await notifySignupCompleted(prisma, {
        organizationId: orgId,
        productKey: "erp_juridico",
      });
    } finally {
      vi.unstubAllEnvs();
    }
    const rows = await prisma.notification.findMany({
      where: { tenantId: TENANT, type: "saas.signup_completed" },
    });
    expect(rows.filter((r) => r.userId === owner)).toHaveLength(1);
    expect(rows[0]!.title).toBe(`Novo cliente SaaS: Escritório ${SFX}`);
    expect(rows[0]!.message).toMatch(/^LegisPro · cadastro concluído/);
  });
});
