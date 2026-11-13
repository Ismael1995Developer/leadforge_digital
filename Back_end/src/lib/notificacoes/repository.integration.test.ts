/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento (mesma
 * exceção deliberada dos demais `*.integration.test.ts` — idempotência via
 * índice único do banco não dá pra provar com mock de Prisma).
 *
 * Cobre a Fase 11 (Central de Notificações): listagem paginada escopada a
 * usuário+Spaces permitidos, contador de não lidas, marcar uma/todas como
 * lidas (sempre por `userId`, nunca um `id` isolado), e o índice único
 * `tenantId+dedupKey` que garante a idempotência NO BANCO.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- notificacoes/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { Prisma } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api-errors";
import {
  createNotification,
  createNotificationIfAbsent,
  listNotifications,
  countUnreadNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from "./repository";

const SPACE = "marketing";
const OTHER_SPACE = "solar";
/** O tenant padrão: é onde `createNotification` grava quando ninguém informa. */
const TENANT = "leadforge";

/** Escopo de leitura: tenant + destinatário + Spaces, sempre os três. */
const escopo = (userId: string, allowedSpaces: string[]) => ({
  tenantId: TENANT,
  userId,
  allowedSpaces,
});

const createdUserIds: string[] = [];

async function createTestUser() {
  const user = await prisma.user.create({
    data: {
      email: `notif-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador de teste (Fase 11)",
      role: "colaborador",
      spaces: [SPACE, OTHER_SPACE],
      active: true,
    },
  });
  createdUserIds.push(user.id);
  return user;
}

afterEach(async () => {
  const userIds = createdUserIds.splice(0);
  if (userIds.length) {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});

describe("createNotification — idempotência garantida no banco (Fase 11)", () => {
  it("dedupKey duplicado (mesmo tenant) → índice único rejeita com P2002, não cria 2ª linha", async () => {
    const user = await createTestUser();
    const dedupKey = `task.activity_missing:${user.id}:${SPACE}:2026-08-19T10:00:00.000Z`;

    await createNotification(prisma, {
      space: SPACE,
      userId: user.id,
      type: "task.activity_missing",
      title: "Sem atividade registrada",
      message:
        "Você está em sua jornada e está há 16 minutos sem uma tarefa em andamento.",
      dedupKey,
    });

    let caught: unknown;
    try {
      await createNotification(prisma, {
        space: SPACE,
        userId: user.id,
        type: "task.activity_missing",
        title: "Sem atividade registrada",
        message: "Tentativa duplicada.",
        dedupKey,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((caught as Prisma.PrismaClientKnownRequestError).code).toBe("P2002");

    const rows = await prisma.notification.findMany({
      where: { userId: user.id, space: SPACE },
    });
    expect(rows).toHaveLength(1);
  });

  it("dedupKey nulo não colide entre notificações diferentes (múltiplos NULL permitidos)", async () => {
    const user = await createTestUser();
    await createNotification(prisma, {
      space: SPACE,
      userId: user.id,
      type: "task.created",
      title: "Nova tarefa",
      message: "Uma tarefa foi criada.",
    });
    await createNotification(prisma, {
      space: SPACE,
      userId: user.id,
      type: "task.created",
      title: "Outra tarefa",
      message: "Outra tarefa foi criada.",
    });

    const rows = await prisma.notification.findMany({
      where: { userId: user.id, space: SPACE },
    });
    expect(rows).toHaveLength(2);
  });
});

describe("listNotifications / countUnreadNotifications — escopo e paginação (Fase 11)", () => {
  it("lista só as notificações do usuário (isolamento entre usuários)", async () => {
    const userA = await createTestUser();
    const userB = await createTestUser();
    await createNotification(prisma, {
      space: SPACE,
      userId: userA.id,
      type: "task.created",
      title: "Para A",
      message: "msg",
    });
    await createNotification(prisma, {
      space: SPACE,
      userId: userB.id,
      type: "task.created",
      title: "Para B",
      message: "msg",
    });

    const resultA = await listNotifications(escopo(userA.id, [SPACE]));
    expect(resultA.notifications).toHaveLength(1);
    expect(resultA.notifications[0].title).toBe("Para A");
  });

  it("Space isolation: não lista notificação de um Space fora dos permitidos", async () => {
    const user = await createTestUser();
    await createNotification(prisma, {
      space: SPACE,
      userId: user.id,
      type: "task.created",
      title: "No marketing",
      message: "msg",
    });
    await createNotification(prisma, {
      space: OTHER_SPACE,
      userId: user.id,
      type: "task.created",
      title: "No solar",
      message: "msg",
    });

    const onlyMarketing = await listNotifications(escopo(user.id, [SPACE]));
    expect(onlyMarketing.notifications).toHaveLength(1);
    expect(onlyMarketing.notifications[0].title).toBe("No marketing");

    const both = await listNotifications(escopo(user.id, [SPACE, OTHER_SPACE]));
    expect(both.notifications).toHaveLength(2);
  });

  it("paginação: pageSize limita, page avança, total reflete todas as linhas", async () => {
    const user = await createTestUser();
    for (let i = 0; i < 5; i++) {
      await createNotification(prisma, {
        space: SPACE,
        userId: user.id,
        type: "task.created",
        title: `Notificação ${i}`,
        message: "msg",
      });
    }

    const page1 = await listNotifications(escopo(user.id, [SPACE]), {
      pageSize: 2,
    });
    expect(page1.notifications).toHaveLength(2);
    expect(page1.total).toBe(5);
    expect(page1.page).toBe(1);

    const page3 = await listNotifications(escopo(user.id, [SPACE]), {
      page: 3,
      pageSize: 2,
    });
    expect(page3.notifications).toHaveLength(1); // 5ª sobra na 3ª página
  });

  it("contador de não lidas conta só readAt null, escopado ao usuário+Spaces", async () => {
    const user = await createTestUser();
    const n1 = await createNotification(prisma, {
      space: SPACE,
      userId: user.id,
      type: "task.created",
      title: "1",
      message: "msg",
    });
    await createNotification(prisma, {
      space: SPACE,
      userId: user.id,
      type: "task.created",
      title: "2",
      message: "msg",
    });
    await prisma.notification.update({
      where: { id: n1.id },
      data: { readAt: new Date() },
    });

    expect(await countUnreadNotifications(escopo(user.id, [SPACE]))).toBe(1);
  });
});

describe("markNotificationRead / markAllNotificationsRead — segurança (Fase 11)", () => {
  it("marca a própria notificação como lida", async () => {
    const user = await createTestUser();
    const n = await createNotification(prisma, {
      space: SPACE,
      userId: user.id,
      type: "task.created",
      title: "1",
      message: "msg",
    });

    await markNotificationRead(n.id, escopo(user.id, [SPACE]));

    const updated = await prisma.notification.findUnique({
      where: { id: n.id },
    });
    expect(updated!.readAt).not.toBeNull();
  });

  it("usuário não consegue marcar como lida a notificação de outro usuário — 404, não vaza existência", async () => {
    const owner = await createTestUser();
    const attacker = await createTestUser();
    const n = await createNotification(prisma, {
      space: SPACE,
      userId: owner.id,
      type: "task.created",
      title: "Só do dono",
      message: "msg",
    });

    await expect(
      markNotificationRead(n.id, escopo(attacker.id, [SPACE])),
    ).rejects.toThrow(NotFoundError);

    const stillUnread = await prisma.notification.findUnique({
      where: { id: n.id },
    });
    expect(stillUnread!.readAt).toBeNull(); // não foi alterada pelo ataque
  });

  it("id inexistente → 404", async () => {
    const user = await createTestUser();
    await expect(
      markNotificationRead("id-que-nao-existe", escopo(user.id, [SPACE])),
    ).rejects.toThrow(NotFoundError);
  });

  it("marcar já lida de novo não lança (idempotente)", async () => {
    const user = await createTestUser();
    const n = await createNotification(prisma, {
      space: SPACE,
      userId: user.id,
      type: "task.created",
      title: "1",
      message: "msg",
    });
    await markNotificationRead(n.id, escopo(user.id, [SPACE]));
    await expect(
      markNotificationRead(n.id, escopo(user.id, [SPACE])),
    ).resolves.not.toThrow();
  });

  it("marca todas como lidas, escopado ao usuário+Spaces permitidos", async () => {
    const user = await createTestUser();
    await createNotification(prisma, {
      space: SPACE,
      userId: user.id,
      type: "task.created",
      title: "1",
      message: "msg",
    });
    await createNotification(prisma, {
      space: OTHER_SPACE,
      userId: user.id,
      type: "task.created",
      title: "2",
      message: "msg",
    });

    // Só marca as do Space permitido (SPACE) — OTHER_SPACE fica de fora.
    const result = await markAllNotificationsRead(escopo(user.id, [SPACE]));
    expect(result.count).toBe(1);
    expect(
      await countUnreadNotifications(escopo(user.id, [SPACE, OTHER_SPACE])),
    ).toBe(1);
  });
});

describe("createNotificationIfAbsent — idempotência sem erro no banco (Bug-027)", () => {
  const base = (userId: string, dedupKey: string | null, message: string) => ({
    space: SPACE,
    userId,
    type: "task.overdue",
    title: "Tarefa atrasada",
    message,
    dedupKey,
  });

  it("mesmo (tenantId, dedupKey) 2x → created true e depois false, 1 linha, sem exceção e sem tocar a existente", async () => {
    const user = await createTestUser();
    const dedupKey = `task.overdue:${randomUUID()}:2026-11-13`;

    expect(
      await createNotificationIfAbsent(prisma, base(user.id, dedupKey, "1ª")),
    ).toEqual({ created: true });
    const [first] = await prisma.notification.findMany({
      where: { userId: user.id },
    });
    // Usuário já leu a primeira: a repetição não pode "desler" nem reescrever.
    await markNotificationRead(first.id, escopo(user.id, [SPACE]));
    const lida = await prisma.notification.findUniqueOrThrow({
      where: { id: first.id },
    });

    expect(
      await createNotificationIfAbsent(prisma, base(user.id, dedupKey, "2ª")),
    ).toEqual({ created: false });

    const rows = await prisma.notification.findMany({
      where: { userId: user.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].tenantId).toBe(TENANT);
    expect(rows[0].message).toBe("1ª");
    expect(rows[0].readAt?.toISOString()).toBe(lida.readAt?.toISOString());
    expect(rows[0].createdAt.toISOString()).toBe(lida.createdAt.toISOString());
  });

  it("colisão dentro de transação interativa não aborta a transação", async () => {
    const user = await createTestUser();
    const dedupKey = `task.overdue:${randomUUID()}:2026-11-13`;
    await createNotificationIfAbsent(prisma, base(user.id, dedupKey, "1ª"));

    // Com `create` + P2002, o Postgres marcaria a transação como abortada e a
    // consulta seguinte falharia ("current transaction is aborted").
    const depois = await prisma.$transaction(async (tx) => {
      const r = await createNotificationIfAbsent(
        tx,
        base(user.id, dedupKey, "2ª"),
      );
      const count = await tx.notification.count({
        where: { userId: user.id },
      });
      return { ...r, count };
    });
    expect(depois).toEqual({ created: false, count: 1 });
  });

  it("sem dedupKey não há idempotência a garantir: cria sempre", async () => {
    const user = await createTestUser();
    expect(
      await createNotificationIfAbsent(prisma, base(user.id, null, "a")),
    ).toEqual({ created: true });
    expect(
      await createNotificationIfAbsent(prisma, base(user.id, null, "b")),
    ).toEqual({ created: true });
    expect(
      await prisma.notification.count({ where: { userId: user.id } }),
    ).toBe(2);
  });
});
