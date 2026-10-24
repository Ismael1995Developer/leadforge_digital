/**
 * O escopo das operações da Central, contra o Postgres real.
 *
 * O risco que estes testes travam: no Prisma, `where: { tenantId: undefined }`
 * NÃO filtra por tenant — apaga o filtro, sem erro nenhum. Uma constante de
 * tenant escondia isso; ao trocá-la por um parâmetro, um valor que escapasse
 * vazio (campo opcional de JWT antigo, `as any`, erro de digitação) passaria a
 * ler notificações de TODOS os tenants. O escopo agora é exigido e um escopo
 * incompleto LANÇA.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- notificacoes/repository.tenant.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { NotFoundError } from "@backend/lib/api-errors";
import {
  countUnreadNotifications,
  createNotificationsIdempotent,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "./repository";

const sfx = randomUUID().slice(0, 8);
const TA = `repo-a-${sfx}`;
const TB = `repo-b-${sfx}`;
const SPACE = "marketing";
const OUTRO = "solar";

const userIds: string[] = [];

async function usuario() {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Teste",
      role: "colaborador",
      spaces: [SPACE, OUTRO],
    },
  });
  userIds.push(u.id);
  return u.id;
}

async function notificar(opts: {
  userId: string;
  tenantId: string;
  space?: string;
  readAt?: Date | null;
}) {
  return prisma.notification.create({
    data: {
      tenantId: opts.tenantId,
      space: opts.space ?? SPACE,
      userId: opts.userId,
      type: "ticket.created",
      title: "t",
      message: "m",
      readAt: opts.readAt ?? null,
    },
  });
}

const escopo = (tenantId: string, userId: string, allowedSpaces = [SPACE]) => ({
  tenantId,
  userId,
  allowedSpaces,
});

beforeEach(async () => {
  await prisma.tenant.createMany({
    data: [
      { id: TA, slug: TA, name: TA },
      { id: TB, slug: TB, name: TB },
    ],
  });
});

afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
  await prisma.tenant.deleteMany({ where: { id: { in: [TA, TB] } } });
});

describe("o risco que motivou o escopo obrigatório", () => {
  it("CARACTERIZAÇÃO: `tenantId: undefined` no Prisma NÃO filtra — enxerga todos os tenants", async () => {
    // Não é um teste do nosso código: prova por que ele precisa recusar
    // escopo incompleto em vez de repassá-lo ao Prisma.
    const u = await usuario();
    await notificar({ userId: u, tenantId: TA });
    await notificar({ userId: u, tenantId: TB });

    const semFiltro = await prisma.notification.count({
      where: { userId: u, tenantId: undefined },
    });

    expect(semFiltro).toBe(2); // atravessou os dois tenants
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["string vazia", ""],
  ])(
    "tenantId %s LANÇA nas quatro operações — nunca alarga a consulta",
    async (_n, valor) => {
      const u = await usuario();
      const n = await notificar({ userId: u, tenantId: TB });
      const ruim = {
        tenantId: valor,
        userId: u,
        allowedSpaces: [SPACE],
      } as never;

      await expect(listNotifications(ruim)).rejects.toThrow(/tenantId/);
      await expect(countUnreadNotifications(ruim)).rejects.toThrow(/tenantId/);
      await expect(markNotificationRead(n.id, ruim)).rejects.toThrow(
        /tenantId/,
      );
      await expect(markAllNotificationsRead(ruim)).rejects.toThrow(/tenantId/);

      // E nada foi tocado.
      expect(
        (await prisma.notification.findUniqueOrThrow({ where: { id: n.id } }))
          .readAt,
      ).toBeNull();
    },
  );

  it.each([
    ["undefined", undefined],
    ["string vazia", ""],
  ])(
    "userId %s LANÇA — uma consulta sem destinatário leria as de todos",
    async (_n, valor) => {
      const ruim = {
        tenantId: TA,
        userId: valor,
        allowedSpaces: [SPACE],
      } as never;

      await expect(listNotifications(ruim)).rejects.toThrow(/userId/);
      await expect(countUnreadNotifications(ruim)).rejects.toThrow(/userId/);
      await expect(markAllNotificationsRead(ruim)).rejects.toThrow(/userId/);
    },
  );

  it("allowedSpaces ausente LANÇA; vazio devolve NADA (nunca 'todos os Spaces')", async () => {
    const u = await usuario();
    await notificar({ userId: u, tenantId: TA });

    await expect(
      listNotifications({
        tenantId: TA,
        userId: u,
        allowedSpaces: undefined,
      } as never),
    ).rejects.toThrow(/allowedSpaces/);

    const vazio = await listNotifications(escopo(TA, u, []));
    expect(vazio.notifications).toEqual([]);
    expect(vazio.total).toBe(0);
    expect(await countUnreadNotifications(escopo(TA, u, []))).toBe(0);
  });

  it("escopo ausente por inteiro LANÇA", async () => {
    await expect(listNotifications(undefined as never)).rejects.toThrow();
    await expect(countUnreadNotifications(null as never)).rejects.toThrow();
  });
});

describe("as quatro operações respeitam tenant, destinatário e Space", () => {
  it("lista e conta: só as do MEU tenant, mesmo com linhas minhas em outro", async () => {
    const u = await usuario();
    const emA = await notificar({ userId: u, tenantId: TA });
    await notificar({ userId: u, tenantId: TB });

    const lista = await listNotifications(escopo(TA, u));

    expect(lista.notifications.map((n) => n.id)).toEqual([emA.id]);
    expect(lista.total).toBe(1); // o total também é do tenant, não só a página
    expect(await countUnreadNotifications(escopo(TA, u))).toBe(1);
    expect(await countUnreadNotifications(escopo(TB, u))).toBe(1);
  });

  it("marcar uma: o tenant errado dá NotFound e não altera nada", async () => {
    const u = await usuario();
    const emB = await notificar({ userId: u, tenantId: TB });

    await expect(
      markNotificationRead(emB.id, escopo(TA, u)),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(
      (await prisma.notification.findUniqueOrThrow({ where: { id: emB.id } }))
        .readAt,
    ).toBeNull();

    await markNotificationRead(emB.id, escopo(TB, u));
    expect(
      (await prisma.notification.findUniqueOrThrow({ where: { id: emB.id } }))
        .readAt,
    ).not.toBeNull();
  });

  it("marcar uma: o destinatário errado dá NotFound", async () => {
    const dono = await usuario();
    const intruso = await usuario();
    const n = await notificar({ userId: dono, tenantId: TA });

    await expect(
      markNotificationRead(n.id, escopo(TA, intruso)),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("marcar uma: um Space sem acesso dá NotFound", async () => {
    const u = await usuario();
    const n = await notificar({ userId: u, tenantId: TA, space: OUTRO });

    await expect(
      markNotificationRead(n.id, escopo(TA, u, [SPACE])),
    ).rejects.toBeInstanceOf(NotFoundError);
    // Com acesso ao Space, funciona.
    await markNotificationRead(n.id, escopo(TA, u, [SPACE, OUTRO]));
  });

  it("marcar uma já lida NÃO é erro (idempotente), mas outra tenant continua sendo", async () => {
    const u = await usuario();
    const n = await notificar({ userId: u, tenantId: TA, readAt: new Date() });

    await expect(
      markNotificationRead(n.id, escopo(TA, u)),
    ).resolves.toBeUndefined();
    await expect(
      markNotificationRead(n.id, escopo(TB, u)),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("marcar todas: só tenant + destinatário + Spaces do escopo", async () => {
    const u = await usuario();
    const outro = await usuario();
    const alvo = await notificar({ userId: u, tenantId: TA, space: SPACE });
    const outroTenant = await notificar({
      userId: u,
      tenantId: TB,
      space: SPACE,
    });
    const outroSpace = await notificar({
      userId: u,
      tenantId: TA,
      space: OUTRO,
    });
    const deOutro = await notificar({
      userId: outro,
      tenantId: TA,
      space: SPACE,
    });

    const r = await markAllNotificationsRead(escopo(TA, u, [SPACE]));

    expect(r.count).toBe(1);
    const lidas = async (id: string) =>
      (await prisma.notification.findUniqueOrThrow({ where: { id } }))
        .readAt !== null;
    expect(await lidas(alvo.id)).toBe(true);
    expect(await lidas(outroTenant.id)).toBe(false);
    expect(await lidas(outroSpace.id)).toBe(false);
    expect(await lidas(deOutro.id)).toBe(false);
  });
});

describe("criação em lote — sem tenant padrão silencioso", () => {
  const base = (userId: string, tenantId?: string) => ({
    tenantId,
    space: SPACE,
    userId,
    type: "ticket.created",
    title: "t",
    message: "m",
    dedupKey: `k:${randomUUID()}`,
  });

  it("exige tenantId explícito — esquecer NÃO cai em silêncio no tenant padrão", async () => {
    const u = await usuario();
    await expect(
      createNotificationsIdempotent(prisma, [base(u, undefined)]),
    ).rejects.toThrow(/tenantId/);
    expect(await prisma.notification.count({ where: { userId: u } })).toBe(0);
  });

  it("uma entrada sem tenant derruba o lote INTEIRO — nada é gravado pela metade", async () => {
    const u = await usuario();
    await expect(
      createNotificationsIdempotent(prisma, [base(u, TA), base(u, undefined)]),
    ).rejects.toThrow(/tenantId/);
    expect(await prisma.notification.count({ where: { userId: u } })).toBe(0);
  });

  it("com tenant explícito grava exatamente nele", async () => {
    const u = await usuario();
    const r = await createNotificationsIdempotent(prisma, [base(u, TB)]);

    expect(r.created).toBe(1);
    const row = await prisma.notification.findFirstOrThrow({
      where: { userId: u },
    });
    expect(row.tenantId).toBe(TB);
  });

  it("exige dedupKey (NULL não colide e passaria por 'idempotente' sem ser)", async () => {
    const u = await usuario();
    await expect(
      createNotificationsIdempotent(prisma, [
        { ...base(u, TA), dedupKey: undefined },
      ]),
    ).rejects.toThrow(/dedupKey/);
  });

  it("a mesma chave em tenants DIFERENTES são notificações diferentes", async () => {
    const u = await usuario();
    const chave = `k:${randomUUID()}`;
    const r = await createNotificationsIdempotent(prisma, [
      { ...base(u, TA), dedupKey: chave },
      { ...base(u, TB), dedupKey: chave },
    ]);
    expect(r.created).toBe(2);
  });
});
