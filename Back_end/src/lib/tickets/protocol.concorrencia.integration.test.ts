/**
 * Protocolo sob concorrência — Postgres real.
 *
 * `max(seq) + 1` é a conta mais fácil de errar num sistema com mais de um
 * processo: duas aberturas simultâneas leem o MESMO máximo e tentam a mesma
 * OS. O advisory lock existe para isso, e é ele que estes testes exercitam —
 * não o caminho feliz.
 *
 * A garantia final é a unique `(tenantId, protocolYear, protocolSeq)`: se o
 * lock falhar, o banco derruba em vez de gravar duas OS iguais em silêncio.
 *
 * Como rodar localmente:
 *   npm run test -- tickets/protocol.concorrencia
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import { nextProtocol, parseProtocol } from "./protocol";

const TENANT_A = `os-a-${randomUUID().slice(0, 8)}`;
const TENANT_B = `os-b-${randomUUID().slice(0, 8)}`;
let seq = 0;

/** Gera um protocolo e GRAVA um ticket com ele, como a abertura real faz. */
async function abrir(tenantId: string, quando: Date) {
  return prisma.$transaction(async (tx) => {
    const os = await nextProtocol(tx, tenantId, quando);
    seq++;
    return tx.ticket.create({
      data: {
        tenantId,
        space: "myfamily",
        number: seq,
        code: `MF-${String(seq).padStart(4, "0")}`,
        type: "suporte",
        requesterName: "F",
        requesterEmail: "f@exemplo.test",
        protocol: os.protocol,
        protocolYear: os.protocolYear,
        protocolSeq: os.protocolSeq,
      },
      select: { protocol: true },
    });
  });
}

beforeEach(async () => {
  seq = 0;
  for (const id of [TENANT_A, TENANT_B]) {
    await prisma.tenant.create({ data: { id, slug: id, name: id } });
  }
});

afterEach(async () => {
  await prisma.ticket.deleteMany({
    where: { tenantId: { in: [TENANT_A, TENANT_B] } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: [TENANT_A, TENANT_B] } },
  });
});

describe("concorrência", () => {
  it("20 aberturas simultâneas geram 20 OS distintas e sem buraco", async () => {
    const quando = new Date("2026-04-10T12:00:00Z");
    const resultados = await Promise.all(
      Array.from({ length: 20 }, () => abrir(TENANT_A, quando)),
    );

    const protocolos = resultados.map((r) => r.protocol!);
    // Distintas: nenhuma colisão.
    expect(new Set(protocolos).size).toBe(20);
    // E contíguas de 1 a 20: o lock serializou de verdade, em vez de cada
    // transação abrir um intervalo próprio.
    const seqs = protocolos
      .map((p) => parseProtocol(p)!.seq)
      .sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("tenants diferentes numeram em paralelo, sem se bloquear nem se misturar", async () => {
    const quando = new Date("2026-04-10T12:00:00Z");
    await Promise.all([
      ...Array.from({ length: 5 }, () => abrir(TENANT_A, quando)),
      ...Array.from({ length: 5 }, () => abrir(TENANT_B, quando)),
    ]);

    for (const tenantId of [TENANT_A, TENANT_B]) {
      const doTenant = await prisma.ticket.findMany({
        where: { tenantId },
        select: { protocolSeq: true },
        orderBy: { protocolSeq: "asc" },
      });
      // Cada inquilino tem a SUA sequência, de 1 a 5 — o lock é por tenant.
      expect(doTenant.map((t) => t.protocolSeq)).toEqual([1, 2, 3, 4, 5]);
    }
  });
});

describe("numeração anual", () => {
  it("reinicia no ano novo, sem colidir com o ano anterior", async () => {
    await abrir(TENANT_A, new Date("2025-12-31T23:00:00Z"));
    await abrir(TENANT_A, new Date("2026-01-01T01:00:00Z"));

    const todos = await prisma.ticket.findMany({
      where: { tenantId: TENANT_A },
      orderBy: { createdAt: "asc" },
      select: { protocol: true },
    });
    const conjunto = new Set(todos.map((t) => t.protocol));
    expect(conjunto).toContain("OS-2025-000001");
    expect(conjunto).toContain("OS-2026-000001");
    // Mesmo sequencial, anos diferentes: a unique é composta, não colide.
    expect(conjunto.size).toBe(2);
  });

  it("o ano vem da data da abertura, não do relógio de agora", async () => {
    const r = await abrir(TENANT_A, new Date("2024-07-04T12:00:00Z"));
    expect(r.protocol).toBe("OS-2024-000001");
  });
});

describe("OS e id interno são coisas distintas", () => {
  it("o protocolo não deriva do id nem do código interno", async () => {
    const criado = await abrir(TENANT_A, new Date("2026-04-10T12:00:00Z"));
    const t = await prisma.ticket.findFirstOrThrow({
      where: { tenantId: TENANT_A },
      select: { id: true, code: true, protocol: true },
    });
    expect(t.protocol).toBe(criado.protocol);
    // Nenhum dos dois aparece dentro do outro: são identificadores separados,
    // e confundi-los faria o público adivinhar o id interno.
    expect(t.protocol).not.toContain(t.id);
    expect(t.id).not.toContain(t.protocol!);
    expect(t.protocol).not.toBe(t.code);
  });
});
