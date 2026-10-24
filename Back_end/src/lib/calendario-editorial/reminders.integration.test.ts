/**
 * Lembrete de posts (calendário editorial) contra Postgres real: QUEM recebe.
 *
 * Regra do proprietário (2026-10-13): só recebe quem o admin habilitou em
 * Usuários → Notificações por e-mail, e usuário de IA nunca. Antes saía para
 * todo usuário do departamento "social mídia" (ou todos os admins), sem opção
 * por pessoa e sem olhar se a conta era de IA — este é o teste que reproduz o
 * defeito.
 *
 * O SMTP é substituído por mock: nenhum e-mail real sai daqui.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", () => ({ sendEmail: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { sendEditorialReminders } from "./reminders";

const TENANT_ID = "leadforge";
const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;

const created = {
  users: [] as string[],
  clients: [] as string[],
  posts: [] as string[],
  tenants: [] as string[],
};
let previousSettings: Awaited<
  ReturnType<typeof prisma.editorialReminderSettings.findUnique>
> = null;

function currentHourSaoPaulo(): number {
  return (
    Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Sao_Paulo",
        hour: "numeric",
        hour12: false,
      }).format(new Date()),
    ) % 24
  );
}

async function user(opts: {
  kind?: "HUMAN" | "AI";
  role?: "admin" | "colaborador";
  active?: boolean;
  emailNotifications?: string[];
  socialMidia?: boolean;
  tenantId?: string | null;
}) {
  const row = await prisma.user.create({
    data: {
      email: `editorial-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Pessoa de teste",
      role: opts.role ?? "colaborador",
      kind: opts.kind ?? "HUMAN",
      spaces: opts.role === "admin" ? [] : ["marketing"],
      active: opts.active ?? true,
      emailNotifications: opts.emailNotifications ?? [],
    },
  });
  created.users.push(row.id);
  const tenantId = opts.tenantId === undefined ? TENANT_ID : opts.tenantId;
  if (tenantId) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: row.id, role: "member", active: true },
    });
  }
  if (opts.socialMidia) {
    await prisma.userSpaceRole.create({
      data: {
        userId: row.id,
        space: "marketing",
        tipo: "CLT",
        departamentos: ["social_midia"],
      },
    });
  }
  return row;
}

/** Um post agendado para amanhã — sem ele o lembrete não tem o que avisar. */
async function postAmanha() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: "marketing",
      companyName: `Cliente editorial ${randomUUID()}`,
    },
  });
  created.clients.push(client.id);
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(12, 0, 0, 0);
  const post = await prisma.contentPost.create({
    data: {
      tenantId: TENANT_ID,
      space: "marketing",
      clientId: client.id,
      date,
      network: "instagram",
      description: "Post de teste",
    },
  });
  created.posts.push(post.id);
}

/** Destinatários deste teste (ignora qualquer usuário alheio do banco). */
function recipients(): string[] {
  return sendEmailMock.mock.calls.map((call) => call[0].to as string);
}

beforeEach(async () => {
  requireTestDatabaseUrl();
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue({ success: true, messageId: "test-id" });
  previousSettings = await prisma.editorialReminderSettings.findUnique({
    where: { tenantId: TENANT_ID },
  });
  // Lembrete ligado e na hora "de agora": a função só envia na hora configurada.
  await prisma.editorialReminderSettings.upsert({
    where: { tenantId: TENANT_ID },
    create: {
      tenantId: TENANT_ID,
      enabled: true,
      sendHour: currentHourSaoPaulo(),
      advanceDays: 1,
    },
    update: { enabled: true, sendHour: currentHourSaoPaulo(), advanceDays: 1 },
  });
  await postAmanha();
});

afterEach(async () => {
  await prisma.contentPost.deleteMany({ where: { id: { in: created.posts } } });
  await prisma.client.deleteMany({ where: { id: { in: created.clients } } });
  await prisma.user.deleteMany({ where: { id: { in: created.users } } });
  await prisma.tenant.deleteMany({ where: { id: { in: created.tenants } } });
  created.posts.length = 0;
  created.clients.length = 0;
  created.users.length = 0;
  created.tenants.length = 0;
  if (previousSettings) {
    await prisma.editorialReminderSettings.update({
      where: { tenantId: TENANT_ID },
      data: {
        enabled: previousSettings.enabled,
        sendHour: previousSettings.sendHour,
        advanceDays: previousSettings.advanceDays,
      },
    });
  } else {
    await prisma.editorialReminderSettings.deleteMany({
      where: { tenantId: TENANT_ID },
    });
  }
});

describe("sendEditorialReminders — quem recebe", () => {
  it("usuário de IA nunca recebe — nem sendo de social mídia, nem com a chave gravada", async () => {
    const agent = await user({
      kind: "AI",
      socialMidia: true,
      emailNotifications: ["editorial.reminder"],
    });
    const enabled = await user({ emailNotifications: ["editorial.reminder"] });

    await sendEditorialReminders();

    expect(recipients()).toContain(enabled.email);
    expect(recipients()).not.toContain(agent.email);
  });

  it("humano só recebe se estiver habilitado; departamento e papel não decidem", async () => {
    const enabled = await user({ emailNotifications: ["editorial.reminder"] });
    const socialSemPermissao = await user({ socialMidia: true });
    const adminSemPermissao = await user({ role: "admin" });
    const adminHabilitado = await user({
      role: "admin",
      emailNotifications: ["editorial.reminder"],
    });

    await sendEditorialReminders();

    const sentTo = recipients();
    expect(sentTo).toContain(enabled.email);
    expect(sentTo).toContain(adminHabilitado.email);
    expect(sentTo).not.toContain(socialSemPermissao.email);
    expect(sentTo).not.toContain(adminSemPermissao.email);
  });

  it("permissão de outro lembrete não libera este", async () => {
    const other = await user({ emailNotifications: ["activity.missing_task"] });

    await sendEditorialReminders();

    expect(recipients()).not.toContain(other.email);
  });

  it("conta desligada não recebe, mesmo habilitada", async () => {
    const off = await user({
      active: false,
      emailNotifications: ["editorial.reminder"],
    });

    await sendEditorialReminders();

    expect(recipients()).not.toContain(off.email);
  });

  it("conta de outro tenant não recebe os posts deste; legada (sem vínculo) recebe", async () => {
    const otherTenant = `editorial-t-${randomUUID().slice(0, 8)}`;
    await prisma.tenant.create({
      data: { id: otherTenant, slug: otherTenant, name: otherTenant },
    });
    created.tenants.push(otherTenant);
    const foreign = await user({
      tenantId: otherTenant,
      emailNotifications: ["editorial.reminder"],
    });
    const legacy = await user({
      tenantId: null,
      emailNotifications: ["editorial.reminder"],
    });

    await sendEditorialReminders();

    expect(recipients()).not.toContain(foreign.email);
    expect(recipients()).toContain(legacy.email);
  });

  it("cada habilitado recebe uma vez só", async () => {
    const enabled = await user({ emailNotifications: ["editorial.reminder"] });

    const result = await sendEditorialReminders();

    expect(recipients().filter((to) => to === enabled.email)).toHaveLength(1);
    expect(result.errors).toBe(0);
  });
});
