/**
 * Backfill do cliente dos chamados de espaço dedicado — Postgres real.
 *
 * O risco é vincular chamado ao cliente errado, ou reescrever um vínculo que
 * alguém já tinha. Tenant próprio por teste: a regra do "único cliente ativo"
 * é contada por tenant + espaço, então nada de fora interfere.
 *
 * Como rodar localmente:
 *   npm run test -- backfill-ticket-dedicated-client
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import {
  aplicarClienteDedicado,
  levantarChamadosSemCliente,
} from "./backfill-ticket-dedicated-client";

const SPACE = "myfamily";
let TENANT = "";
let seq = 0;

async function client(status: "ACTIVE" | "PAUSED" = "ACTIVE") {
  return prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente ${randomUUID().slice(0, 6)}`,
      status,
    },
    select: { id: true },
  });
}

async function ticket(opts: { clientId?: string; deleted?: boolean } = {}) {
  seq++;
  const t = await prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      number: seq,
      code: `MF-${String(seq).padStart(4, "0")}`,
      type: "suporte",
      requesterName: "Fulano",
      requesterEmail: "fulano@exemplo.test",
      clientId: opts.clientId ?? null,
      deletedAt: opts.deleted ? new Date() : null,
    },
  });
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `[TICKET ${t.code}]`,
      ticketId: t.id,
      clientId: opts.clientId ?? null,
    },
  });
  return { ticket: t, task };
}

beforeEach(async () => {
  seq = 0;
  TENANT = `tc-${randomUUID().slice(0, 8)}`;
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
});

afterEach(async () => {
  const where = { tenantId: TENANT };
  await prisma.task.deleteMany({ where });
  await prisma.ticket.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
});

describe("levantarChamadosSemCliente", () => {
  it("conta só os chamados sem cliente e não excluídos, e aponta o cliente-alvo", async () => {
    const alvo = await client();
    await client("PAUSED");
    await ticket();
    await ticket();
    await ticket({ clientId: alvo.id });
    await ticket({ deleted: true });

    const r = await levantarChamadosSemCliente(TENANT);
    expect(r).toEqual([
      { tenantId: TENANT, space: SPACE, semCliente: 2, clientId: alvo.id },
    ]);
  });
});

describe("aplicarClienteDedicado", () => {
  it("vincula chamado e Task ao único cliente ativo; idempotente", async () => {
    const alvo = await client();
    const a = await ticket();
    const b = await ticket();
    const excluido = await ticket({ deleted: true });

    expect(await aplicarClienteDedicado(TENANT, SPACE)).toEqual({
      tickets: 2,
      tasks: 2,
    });
    for (const { ticket: t, task } of [a, b]) {
      const [tk, ts] = await Promise.all([
        prisma.ticket.findUniqueOrThrow({ where: { id: t.id } }),
        prisma.task.findUniqueOrThrow({ where: { id: task.id } }),
      ]);
      expect(tk.clientId).toBe(alvo.id);
      expect(ts.clientId).toBe(alvo.id);
    }
    // Excluído fica como estava: o backfill não volta a cobrá-lo.
    const ex = await prisma.ticket.findUniqueOrThrow({
      where: { id: excluido.ticket.id },
    });
    expect(ex.clientId).toBeNull();

    expect(await aplicarClienteDedicado(TENANT, SPACE)).toEqual({
      tickets: 0,
      tasks: 0,
    });
  });

  it("nunca reescreve um vínculo que já existia", async () => {
    const antigo = await client("PAUSED");
    await client();
    const jaVinculado = await ticket({ clientId: antigo.id });

    await aplicarClienteDedicado(TENANT, SPACE);
    const tk = await prisma.ticket.findUniqueOrThrow({
      where: { id: jaVinculado.ticket.id },
    });
    expect(tk.clientId).toBe(antigo.id);
  });

  it("dois clientes ativos: ambíguo, nada é gravado", async () => {
    await client();
    await client();
    const t = await ticket();

    expect(await aplicarClienteDedicado(TENANT, SPACE)).toEqual({
      tickets: 0,
      tasks: 0,
    });
    const tk = await prisma.ticket.findUniqueOrThrow({
      where: { id: t.ticket.id },
    });
    expect(tk.clientId).toBeNull();
  });
});
