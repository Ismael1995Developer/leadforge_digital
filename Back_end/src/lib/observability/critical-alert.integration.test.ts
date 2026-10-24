/**
 * Alerta de CRITICAL — Postgres real de teste: quem recebe, dedupe de
 * tempestade, isolamento por tenant e o que NÃO vai no aviso.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("./fileSink", () => ({ writeToJsonlFile: vi.fn() }));
// Implementação REAL por padrão; o teste de falha a derruba uma vez.
vi.mock("@backend/lib/notificacoes/repository", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@backend/lib/notificacoes/repository")
    >();
  return {
    ...actual,
    createNotificationsIdempotent: vi.fn(actual.createNotificationsIdempotent),
  };
});

import { prisma } from "@backend/lib/prisma";
import { createNotificationsIdempotent } from "@backend/lib/notificacoes/repository";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  CRITICAL_ALERT_TYPE,
  CRITICAL_ALERT_WINDOW_MS,
  alertOnCritical,
  resetCriticalAlertMemoForTest,
} from "./critical-alert";
import { logCritical, logError } from "./logger";

const sfx = randomUUID().slice(0, 8);
const T1 = `crit-a-${sfx}`;
const T2 = `crit-b-${sfx}`;
const criados = { users: [] as string[], tenants: [] as string[] };

async function usuario(
  tenantId: string,
  opts: {
    role?: "owner" | "member";
    kind?: "HUMAN" | "AI";
    active?: boolean;
    membershipActive?: boolean;
  } = {},
) {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@crit.test`,
      password: "x",
      name: "Fixture Crítico",
      role: "admin",
      kind: opts.kind ?? "HUMAN",
      active: opts.active ?? true,
    },
  });
  criados.users.push(u.id);
  await prisma.tenantMembership.create({
    data: {
      tenantId,
      userId: u.id,
      role: opts.role ?? "owner",
      active: opts.membershipActive ?? true,
    },
  });
  return u;
}

const avisos = (tenantId: string) =>
  prisma.notification.findMany({
    where: { tenantId, type: CRITICAL_ALERT_TYPE },
    orderBy: { createdAt: "asc" },
  });

beforeEach(async () => {
  requireTestDatabaseUrl();
  resetCriticalAlertMemoForTest();
  for (const id of [T1, T2]) {
    await prisma.tenant.create({ data: { id, slug: id, name: id } });
    criados.tenants.push(id);
  }
});

afterEach(async () => {
  await prisma.notification.deleteMany({
    where: { tenantId: { in: [T1, T2] } },
  });
  await prisma.technicalLogEvent.deleteMany({
    where: { tenantId: { in: [T1, T2] } },
  });
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
  vi.restoreAllMocks();
});

describe("alertOnCritical", () => {
  it("avisa só os donos humanos e ativos do tenant do evento", async () => {
    const dono = await usuario(T1);
    await usuario(T1, { role: "member" }); // não é dono
    await usuario(T1, { kind: "AI" }); // agente de IA nunca recebe
    await usuario(T1, { active: false }); // desativado
    await usuario(T1, { membershipActive: false }); // vínculo revogado
    await usuario(T2); // dono de OUTRO tenant

    await alertOnCritical({
      scope: "pagamentos",
      action: "gateway-payment",
      requestId: "req-123",
      tenantId: T1,
      space: "marketing",
    });

    const rows = await avisos(T1);
    expect(rows.map((r) => r.userId)).toEqual([dono.id]);
    expect(await avisos(T2)).toHaveLength(0);
    expect(rows[0]).toMatchObject({
      space: "marketing",
      title: "Falha crítica: pagamentos · gateway-payment",
      message:
        "Um evento crítico foi registrado no log técnico. Referência: req-123.",
      entityType: null,
      entityId: null,
    });
  });

  it("tempestade do mesmo erro vira UM aviso por destinatário (mesmo sem o cache em memória)", async () => {
    const a = await usuario(T1);
    const b = await usuario(T1);
    const evento = {
      scope: "agendador",
      action: "job-failed",
      tenantId: T1,
    };
    const agora = Date.now();

    for (let i = 0; i < 20; i++) await alertOnCritical(evento, agora + i);
    resetCriticalAlertMemoForTest(); // outra instância do servidor
    await alertOnCritical(evento, agora + 1000);

    const rows = await avisos(T1);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.userId).sort()).toEqual([a.id, b.id].sort());
  });

  it("depois da janela, o mesmo erro avisa de novo; erro diferente avisa na hora", async () => {
    await usuario(T1);
    const base = { scope: "pagamentos", tenantId: T1 };
    const agora = Date.now();

    await alertOnCritical({ ...base, action: "a" }, agora);
    await alertOnCritical({ ...base, action: "b" }, agora);
    await alertOnCritical(
      { ...base, action: "a" },
      agora + CRITICAL_ALERT_WINDOW_MS + 1,
    );

    expect(await avisos(T1)).toHaveLength(3);
  });

  it("não vaza segredo, e-mail, token nem metadata no aviso", async () => {
    await usuario(T1);
    await logCritical({
      scope: "pagamentos",
      action: "webhook",
      message:
        "Falha com cliente@exemplo.com token=abc123SEGREDO Authorization: Bearer xyz.789.tok",
      tenantId: T1,
      metadata: { rawPayload: { cpf: "123.456.789-09" }, senha: "hunter2" },
    });

    const [aviso] = await avisos(T1);
    const todo = JSON.stringify(aviso);
    expect(todo).not.toContain("cliente@exemplo.com");
    expect(todo).not.toContain("abc123SEGREDO");
    expect(todo).not.toContain("xyz.789.tok");
    expect(todo).not.toContain("123.456.789-09");
    expect(todo).not.toContain("hunter2");
    expect(aviso.metadata).toBeNull();
  });

  it("logCritical grava o histórico E avisa; ERROR só grava", async () => {
    await usuario(T1);
    await logError({
      scope: "x",
      action: "y",
      tenantId: T1,
    });
    expect(await avisos(T1)).toHaveLength(0);

    await logCritical({
      scope: "x",
      action: "z",
      tenantId: T1,
    });
    expect(await avisos(T1)).toHaveLength(1);
    const historico = await prisma.technicalLogEvent.findMany({
      where: { tenantId: T1 },
      select: { level: true },
    });
    expect(historico.map((h) => h.level).sort()).toEqual(["CRITICAL", "ERROR"]);
  });

  it("falha ao avisar nunca derruba o logger nem registra CRITICAL de novo", async () => {
    await usuario(T1);
    vi.mocked(createNotificationsIdempotent).mockRejectedValueOnce(
      new Error("banco fora"),
    );
    const silencio = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    try {
      await expect(
        logCritical({
          scope: "x",
          action: "k",
          message: "grave",
          tenantId: T1,
        }),
      ).resolves.toBeUndefined();
    } finally {
      silencio.mockRestore();
    }

    const historico = await prisma.technicalLogEvent.count({
      where: { tenantId: T1, level: "CRITICAL" },
    });
    expect(historico).toBe(1); // só o original, sem laço
    expect(await avisos(T1)).toHaveLength(0);
  });

  it("espaço inválido ou ausente cai no padrão (nunca grava espaço arbitrário)", async () => {
    await usuario(T1);
    await alertOnCritical({
      scope: "x",
      action: "y",
      tenantId: T1,
      space: "inexistente",
    });
    const [aviso] = await avisos(T1);
    expect(aviso.space).toBe("marketing");
  });
});
