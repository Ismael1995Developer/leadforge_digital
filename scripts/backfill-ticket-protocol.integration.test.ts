/**
 * Backfill do protocolo — Postgres real.
 *
 * O risco aqui é numeração: dois tickets com a mesma OS, ou a OS de um ticket
 * mudando entre execuções. A unique do banco pega o primeiro caso; estes
 * testes pegam o segundo, que é silencioso.
 *
 * Como rodar localmente:
 *   npm run test -- backfill-ticket-protocol
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import {
  aplicarProtocolos,
  levantarProtocolos,
} from "./backfill-ticket-protocol";

const TENANT = `tk-${randomUUID().slice(0, 8)}`;
let seq = 0;

async function ticket(createdAt: string, opts: { protocol?: string } = {}) {
  seq++;
  return prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space: "myfamily",
      number: seq,
      code: `MF-${String(seq).padStart(4, "0")}`,
      type: "suporte",
      requesterName: "Fulano",
      requesterEmail: "fulano@exemplo.test",
      createdAt: new Date(createdAt),
      ...(opts.protocol
        ? {
            protocol: opts.protocol,
            protocolYear: Number(opts.protocol.slice(3, 7)),
            protocolSeq: Number(opts.protocol.slice(8)),
          }
        : {}),
    },
  });
}

beforeEach(async () => {
  seq = 0;
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
});

afterEach(async () => {
  await prisma.ticket.deleteMany({ where: { tenantId: TENANT } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
});

describe("levantarProtocolos", () => {
  it("conta o que falta, separado por ano de ABERTURA", async () => {
    await ticket("2025-03-10T12:00:00Z");
    await ticket("2026-01-05T12:00:00Z");
    await ticket("2026-02-05T12:00:00Z");
    await ticket("2026-02-06T12:00:00Z", { protocol: "OS-2026-000009" });

    const r = await levantarProtocolos(TENANT);
    expect(r.total).toBe(4);
    expect(r.jaTem).toBe(1);
    expect(r.faltamPorAno).toEqual({ 2025: 1, 2026: 2 });
  });
});

describe("aplicarProtocolos", () => {
  it("usa o ano da ABERTURA, não o ano de hoje", async () => {
    const antigo = await ticket("2025-03-10T12:00:00Z");
    await aplicarProtocolos(TENANT);

    const depois = await prisma.ticket.findUniqueOrThrow({
      where: { id: antigo.id },
      select: { protocol: true, protocolYear: true },
    });
    // Carimbar 2026 num ticket de 2025 destruiria a leitura que o número dá.
    expect(depois.protocol).toBe("OS-2025-000001");
    expect(depois.protocolYear).toBe(2025);
  });

  it("numera por ordem de abertura, reiniciando a cada ano", async () => {
    await ticket("2025-01-01T00:00:00Z");
    await ticket("2025-06-01T00:00:00Z");
    await ticket("2026-01-01T00:00:00Z");

    await aplicarProtocolos(TENANT);
    const todos = await prisma.ticket.findMany({
      where: { tenantId: TENANT },
      orderBy: { createdAt: "asc" },
      select: { protocol: true },
    });
    expect(todos.map((t) => t.protocol)).toEqual([
      "OS-2025-000001",
      "OS-2025-000002",
      "OS-2026-000001",
    ]);
  });

  it("continua a numeração de onde o ano parou — nunca colide", async () => {
    await ticket("2026-05-01T00:00:00Z", { protocol: "OS-2026-000007" });
    await ticket("2026-05-02T00:00:00Z");

    await aplicarProtocolos(TENANT);
    const novo = await prisma.ticket.findFirst({
      where: { tenantId: TENANT, protocolSeq: { gt: 7 } },
      select: { protocol: true },
    });
    expect(novo?.protocol).toBe("OS-2026-000008");
  });

  it("é idempotente: rodar de novo não muda protocolo nenhum", async () => {
    await ticket("2026-01-01T00:00:00Z");
    await ticket("2026-01-02T00:00:00Z");

    const primeira = await aplicarProtocolos(TENANT);
    const depoisDaPrimeira = await prisma.ticket.findMany({
      where: { tenantId: TENANT },
      orderBy: { createdAt: "asc" },
      select: { id: true, protocol: true },
    });

    const segunda = await aplicarProtocolos(TENANT);
    const depoisDaSegunda = await prisma.ticket.findMany({
      where: { tenantId: TENANT },
      orderBy: { createdAt: "asc" },
      select: { id: true, protocol: true },
    });

    expect(primeira).toBe(2);
    expect(segunda).toBe(0);
    // O MESMO ticket mantém o MESMO número — é isso que torna o protocolo
    // citável por telefone depois de uma segunda execução do script.
    expect(depoisDaSegunda).toEqual(depoisDaPrimeira);
  });

  it("não reescreve protocolo já atribuído", async () => {
    const jaTinha = await ticket("2026-01-01T00:00:00Z", {
      protocol: "OS-2026-000042",
    });
    await aplicarProtocolos(TENANT);
    const depois = await prisma.ticket.findUniqueOrThrow({
      where: { id: jaTinha.id },
      select: { protocol: true },
    });
    expect(depois.protocol).toBe("OS-2026-000042");
  });

  it("o banco recusa duas OS iguais no mesmo tenant", async () => {
    await ticket("2026-01-01T00:00:00Z", { protocol: "OS-2026-000001" });
    // A garantia não é do código: é a unique. Se o script tiver um bug de
    // numeração, o banco derruba em vez de gravar duplicado em silêncio.
    await expect(
      ticket("2026-01-02T00:00:00Z", { protocol: "OS-2026-000001" }),
    ).rejects.toThrow();
  });
});
