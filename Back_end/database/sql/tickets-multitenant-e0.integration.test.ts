/**
 * O SQL do E0 contra um Postgres real de TESTE (`_test`/`_ci`) — nunca contra
 * dado de produção.
 *
 * Duas coisas que o teste estático não prova:
 *   1. que TODA consulta roda (nome de tabela e de coluna certos, sintaxe válida)
 *      — SQL escrito à mão e nunca executado é a forma mais comum de entregar um
 *      inventário que falha na hora em que alguém precisa dele;
 *   2. que cada consulta responde a pergunta que diz responder — com um cenário
 *      montado de propósito: usuário legado, vínculo revogado, vínculo em dois
 *      tenants, tenant sem dono e chamado de tenant que não existe.
 *
 * Tudo roda em transação `READ ONLY`, como o arquivo. As fixtures são gravadas
 * FORA dela, com ids únicos, e removidas no fim.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- Back_end/database/sql/tickets-multitenant-e0.integration
 */

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { readSqlStatements } from "./statements";

const ARQUIVO = join(
  process.cwd(),
  "Back_end/database/sql/tickets-multitenant-e0.sql",
);
const consultas = readSqlStatements(ARQUIVO).filter((s) => s.label !== null);

type Linha = Record<string, unknown>;

/** Uma consulta, na mesma modalidade em que o arquivo a executa: só leitura. */
async function rodar(label: string): Promise<Linha[]> {
  const q = consultas.find((c) => c.label === label);
  if (!q) throw new Error(`Consulta ${label} não existe no arquivo.`);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return tx.$queryRawUnsafe<Linha[]>(q.sql);
  });
}

const sfx = randomUUID().slice(0, 8);
const T1 = `e0-a-${sfx}`;
const T2 = `e0-b-${sfx}`;
const ORFAO = `e0-orfao-${sfx}`;

const ids = {
  dono: "",
  ativo: "",
  revogado: "",
  misto: "",
  multi: "",
  desligado: "",
  legado: "",
  legadoDesligado: "",
  soEmT2: "",
};

async function usuario(active = true) {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@e0.test`,
      password: "x",
      name: "Fixture E0",
      role: "colaborador",
      active,
    },
  });
  return u.id;
}

const vinculo = (
  tenantId: string,
  userId: string,
  role: string,
  active: boolean,
) =>
  prisma.tenantMembership.create({ data: { tenantId, userId, role, active } });

beforeAll(async () => {
  await prisma.tenant.createMany({
    data: [
      { id: T1, slug: T1, name: T1 },
      { id: T2, slug: T2, name: T2 },
    ],
  });
  ids.dono = await usuario();
  ids.ativo = await usuario();
  ids.revogado = await usuario();
  ids.misto = await usuario();
  ids.multi = await usuario();
  ids.desligado = await usuario(false);
  ids.legado = await usuario();
  ids.legadoDesligado = await usuario(false);
  ids.soEmT2 = await usuario();

  await vinculo(T1, ids.dono, "owner", true);
  await vinculo(T1, ids.ativo, "member", true);
  await vinculo(T1, ids.revogado, "member", false);
  await vinculo(T1, ids.misto, "member", true);
  await vinculo(T2, ids.misto, "member", false);
  await vinculo(T1, ids.multi, "member", true);
  await vinculo(T2, ids.multi, "member", true);
  await vinculo(T1, ids.desligado, "member", true);
  await vinculo(T2, ids.soEmT2, "member", true);

  // Chamado num tenant que NÃO existe: `Ticket.tenantId` não tem FK.
  await prisma.ticket.create({
    data: {
      tenantId: ORFAO,
      space: "myfamily",
      number: 1,
      code: `E0-${sfx}`,
      type: "suporte",
      requesterName: "Fixture E0",
      requesterEmail: `${randomUUID()}@e0.test`,
    },
  });

  await prisma.notification.createMany({
    data: [ids.ativo, ids.legado].map((userId) => ({
      tenantId: T1,
      space: "myfamily",
      userId,
      type: "ticket.created",
      title: "Fixture E0",
      message: "Fixture E0",
    })),
  });
});

afterAll(async () => {
  await prisma.notification.deleteMany({ where: { tenantId: T1 } });
  await prisma.ticket.deleteMany({ where: { tenantId: ORFAO } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
  await prisma.tenant.deleteMany({ where: { id: { in: [T1, T2] } } });
});

const emAlgumaLinha = (rows: Linha[], campo: string, valor: unknown) =>
  rows.some((r) => r[campo] === valor);

describe("toda consulta roda, em transação de leitura", () => {
  it.each(consultas.map((c) => [c.label]))(
    "%s executa sem erro",
    async (label) => {
      const rows = await rodar(label as string);
      expect(Array.isArray(rows)).toBe(true);
    },
  );

  it("a transação READ ONLY recusa escrita — é a trava que o arquivo usa", async () => {
    const criar = prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      await tx.$executeRawUnsafe(
        `INSERT INTO "Tenant" ("id","slug","name","updatedAt") VALUES ('${ORFAO}','${ORFAO}','x',now())`,
      );
    });

    await expect(criar).rejects.toThrow(/read-only transaction/i);
    expect(await prisma.tenant.findUnique({ where: { id: ORFAO } })).toBeNull();
  });
});

describe("cada consulta responde o que diz responder", () => {
  it("Q01 — conta vínculos ativos, inativos e donos por tenant", async () => {
    const rows = await rodar("Q01");
    const t1 = rows.find((r) => r.id === T1)!;
    const t2 = rows.find((r) => r.id === T2)!;

    expect(Number(t1.vinculos_ativos)).toBe(5);
    expect(Number(t1.vinculos_inativos)).toBe(1);
    expect(Number(t1.donos_ativos)).toBe(1);
    expect(Number(t2.vinculos_ativos)).toBe(2);
    expect(Number(t2.vinculos_inativos)).toBe(1);
    expect(Number(t2.donos_ativos)).toBe(0);
  });

  it("Q02 — panorama de usuários traz as colunas prometidas", async () => {
    const [r] = await rodar("Q02");
    for (const k of [
      "total",
      "ativos",
      "masters",
      "admins",
      "colaboradores",
      "papel_fora_do_vocabulario",
    ]) {
      expect(r, k).toHaveProperty(k);
    }
  });

  it("Q03 — só o usuário SEM nenhuma linha de vínculo é legado", async () => {
    const rows = await rodar("Q03");

    expect(emAlgumaLinha(rows, "id", ids.legado)).toBe(true);
    for (const naoLegado of [ids.ativo, ids.revogado, ids.misto, ids.multi]) {
      expect(emAlgumaLinha(rows, "id", naoLegado)).toBe(false);
    }
  });

  it("Q04 — só quem tem TODOS os vínculos revogados; quem tem um ativo fica de fora", async () => {
    const rows = await rodar("Q04");

    expect(emAlgumaLinha(rows, "id", ids.revogado)).toBe(true);
    expect(emAlgumaLinha(rows, "id", ids.misto)).toBe(false);
    expect(emAlgumaLinha(rows, "id", ids.legado)).toBe(false);
  });

  it("Q05 — vínculo ativo em dois tenants ativos; revogado num deles não conta", async () => {
    const rows = await rodar("Q05");

    expect(emAlgumaLinha(rows, "userId", ids.multi)).toBe(true);
    expect(emAlgumaLinha(rows, "userId", ids.misto)).toBe(false);
  });

  it("Q06 — vínculo ativo de usuário desligado é apontado", async () => {
    const rows = await rodar("Q06");

    const linha = rows.find((r) => r.userId === ids.desligado);
    expect(linha).toMatchObject({ tenantId: T1, usuario_ativo: false });
  });

  it("Q07 — tenant ativo sem dono aparece; o que tem dono não", async () => {
    const rows = await rodar("Q07");

    expect(emAlgumaLinha(rows, "id", T2)).toBe(true);
    expect(emAlgumaLinha(rows, "id", T1)).toBe(false);
  });

  it("Q08 — chamado de tenant inexistente é marcado como resíduo", async () => {
    const rows = await rodar("Q08");

    const orfao = rows.find((r) => r.tenantId === ORFAO)!;
    expect(orfao).toMatchObject({
      space: "myfamily",
      tenant_inexistente: true,
    });
    expect(Number(orfao.chamados)).toBe(1);
  });

  it("Q10 — notificação de quem não tem vínculo ativo no tenant é contada à parte", async () => {
    const rows = await rodar("Q10");

    const t1 = rows.find((r) => r.tenantId === T1)!;
    expect(Number(t1.notificacoes)).toBe(2);
    expect(Number(t1.destinatario_sem_vinculo_ativo)).toBe(1);
  });

  it("Q11 — devolve UMA linha, com quem recebe e quem fica de fora", async () => {
    const rows = await rodar("Q11");

    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveProperty("recebem");
    expect(rows[0]).toHaveProperty("ficam_de_fora_sem_vinculo");
  });
});

describe("M1 (proposta de backfill) — ensaio numa transação REVERTIDA", () => {
  const M1 = readSqlStatements(
    join(
      process.cwd(),
      "Back_end/database/sql/tickets-multitenant-m1-backfill.proposta.sql",
    ),
  ).find((x) => /^WITH\b/i.test(x.sql))!.sql;

  class Reversao extends Error {}

  const assinatura = (v: { updatedAt: Date; active: boolean; role: string }) =>
    `${v.updatedAt.getTime()}:${v.active}:${v.role}`;

  it("vincula só o legado; não restaura revogado, não toca em ninguém mais e é idempotente", async () => {
    const sql = M1.replaceAll("<TENANT_ID>", T1);
    const meus = { userId: { in: Object.values(ids) } };
    const antes = new Map(
      (await prisma.tenantMembership.findMany({ where: meus })).map((v) => [
        v.id,
        assinatura(v),
      ]),
    );
    const contar = async (tx: Pick<typeof prisma, "$queryRawUnsafe">) =>
      Number(
        ((await tx.$queryRawUnsafe<Linha[]>(sql))[0] ?? {}).vinculos_criados,
      );
    const visto = {} as {
      primeiro: number;
      segundo: number;
      legado: { tenantId: string; role: string; active: boolean }[];
      legadoDesligado: { tenantId: string; role: string; active: boolean }[];
      depois: {
        id: string;
        userId: string;
        tenantId: string;
        updatedAt: Date;
        active: boolean;
        role: string;
      }[];
    };

    // Os resultados são guardados e conferidos FORA: uma asserção que falha
    // dentro da transação viraria o erro da reversão e esconderia a causa.
    await expect(
      prisma.$transaction(async (tx) => {
        visto.primeiro = await contar(tx);
        visto.legado = await tx.tenantMembership.findMany({
          where: { userId: ids.legado },
        });
        visto.legadoDesligado = await tx.tenantMembership.findMany({
          where: { userId: ids.legadoDesligado },
        });
        visto.depois = await tx.tenantMembership.findMany({ where: meus });
        visto.segundo = await contar(tx);
        throw new Reversao();
      }),
    ).rejects.toBeInstanceOf(Reversao);

    // O legado ganhou UM vínculo ativo, no tenant informado, como member.
    expect(visto.primeiro).toBeGreaterThanOrEqual(2);
    expect(visto.legado).toMatchObject([
      { tenantId: T1, role: "member", active: true },
    ]);
    // A conta desligada e legada também: o login é barrado por User.active.
    expect(visto.legadoDesligado).toMatchObject([
      { tenantId: T1, role: "member", active: true },
    ]);
    // Todo vínculo que JÁ existia segue idêntico — o revogado continua revogado.
    for (const [id, antesDele] of antes) {
      const v = visto.depois.find((x) => x.id === id)!;
      expect(assinatura(v), id).toBe(antesDele);
    }
    expect(
      visto.depois.filter((v) => v.tenantId === T1 && !v.active),
    ).toHaveLength(1);
    // Quem já tem vínculo, mesmo só em OUTRO tenant, não é legado: fica como está.
    // (É o caso que só o `NOT EXISTS` protege — o `DO NOTHING` não o alcança.)
    expect(
      visto.depois
        .filter((v) => v.userId === ids.soEmT2)
        .map((v) => v.tenantId),
    ).toEqual([T2]);
    // Rodar de novo não cria nada: quem acabou de ser vinculado tem linha.
    expect(visto.segundo).toBe(0);
    // E a reversão foi real: fora da transação, o legado continua sem vínculo.
    expect(
      await prisma.tenantMembership.count({ where: { userId: ids.legado } }),
    ).toBe(0);
  });
});
