/**
 * Chaves de API dos agentes de IA — Postgres real, sem mock de Prisma.
 * Prova as regras que só valem no banco: só o hash é gravado, alvo fora do
 * tenant é 404, conta de dois tenants exige Master, só agente de IA ativo
 * recebe chave, teto de chaves ativas e revogação idempotente com auditoria.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- usuarios/api-keys.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api";
import {
  MAX_ACTIVE_KEYS_PER_AGENT,
  createAgentApiKey,
  hashApiKey,
  listAgentApiKeys,
  revokeAgentApiKey,
} from "./api-keys";
import type { UserScope } from "./tenant-scope";

const sfx = randomUUID().slice(0, 8);
const TA = `key-a-${sfx}`;
const TB = `key-b-${sfx}`;
const DIA = 24 * 60 * 60 * 1000;

const criados = { users: [] as string[], tenants: [] as string[] };

async function usuario(
  opts: {
    kind?: "HUMAN" | "AI";
    active?: boolean;
    tenants?: string[];
  } = {},
) {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@chaves.test`,
      password: "x",
      name: "Fixture Chaves",
      role: "colaborador",
      kind: opts.kind ?? "AI",
      active: opts.active ?? true,
    },
  });
  criados.users.push(u.id);
  for (const tenantId of opts.tenants ?? [TA]) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: u.id, role: "member", active: true },
    });
  }
  return u;
}

const dono = (tenantId: string, master = false): UserScope => ({
  tenantId,
  actorId: "dono-de-teste",
  master,
});

beforeEach(async () => {
  for (const id of [TA, TB]) {
    await prisma.tenant.create({ data: { id, slug: id, name: id } });
    criados.tenants.push(id);
  }
});

afterEach(async () => {
  const tenants = criados.tenants.splice(0);
  await prisma.userActivityEvent.deleteMany({
    where: { tenantId: { in: tenants } },
  });
  // A chave sai junto com o usuário (onDelete: Cascade).
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
});

describe("createAgentApiKey", () => {
  it("devolve o segredo uma vez; no banco só ficam hash e prefixo", async () => {
    const agente = await usuario();
    const antes = Date.now();

    const { key, apiKey } = await createAgentApiKey(agente.id, dono(TA), {
      name: "Claude — tarefas",
      expiresInDays: 90,
    });

    expect(key.startsWith(`${apiKey.prefix}_`)).toBe(true);
    expect(apiKey.status).toBe("ACTIVE");
    const validade = new Date(apiKey.expiresAt!).getTime() - antes;
    expect(validade).toBeGreaterThan(89 * DIA);
    expect(validade).toBeLessThanOrEqual(90 * DIA + 5000);

    const row = await prisma.userApiKey.findUniqueOrThrow({
      where: { id: apiKey.id },
    });
    expect(row.keyHash).toBe(hashApiKey(key));
    expect(JSON.stringify(row)).not.toContain(key);
    expect(row.tenantId).toBe(TA);
    expect(row.createdById).toBe("dono-de-teste");

    // Trilha: quem gerou e o prefixo — nunca o segredo.
    const evento = await prisma.userActivityEvent.findFirstOrThrow({
      where: { tenantId: TA, type: "API_KEY_CREATED", entityId: agente.id },
    });
    expect(JSON.stringify(evento)).not.toContain(key);
    expect(evento.changes).toEqual([
      { field: "chave", from: null, to: apiKey.prefix },
    ]);
  });

  it("sem validade é escolha explícita — expiresAt null", async () => {
    const agente = await usuario();
    const { apiKey } = await createAgentApiKey(agente.id, dono(TA), {
      name: "n8n",
      expiresInDays: null,
    });
    expect(apiKey.expiresAt).toBeNull();
  });

  it("pessoa não recebe chave — entra pelo login", async () => {
    const pessoa = await usuario({ kind: "HUMAN" });
    await expect(
      createAgentApiKey(pessoa.id, dono(TA), { name: "x", expiresInDays: 30 }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(
      await prisma.userApiKey.count({ where: { userId: pessoa.id } }),
    ).toBe(0);
  });

  it("agente desativado não recebe chave nova", async () => {
    const agente = await usuario({ active: false });
    await expect(
      createAgentApiKey(agente.id, dono(TA), { name: "x", expiresInDays: 30 }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("agente de outro tenant é 404 — nem confirma que existe", async () => {
    const alheio = await usuario({ tenants: [TB] });
    await expect(
      createAgentApiKey(alheio.id, dono(TA), { name: "x", expiresInDays: 30 }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(
      await prisma.userApiKey.count({ where: { userId: alheio.id } }),
    ).toBe(0);
  });

  it("agente que também é de outro tenant só ganha chave por Master", async () => {
    const compartilhado = await usuario({ tenants: [TA, TB] });
    await expect(
      createAgentApiKey(compartilhado.id, dono(TA), {
        name: "x",
        expiresInDays: 30,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const { apiKey } = await createAgentApiKey(
      compartilhado.id,
      dono(TA, true),
      { name: "x", expiresInDays: 30 },
    );
    expect(apiKey.status).toBe("ACTIVE");
  });

  it(`teto de ${MAX_ACTIVE_KEYS_PER_AGENT} chaves ativas — revogada não conta`, async () => {
    const agente = await usuario();
    const geradas = [];
    for (let i = 0; i < MAX_ACTIVE_KEYS_PER_AGENT; i++) {
      geradas.push(
        await createAgentApiKey(agente.id, dono(TA), {
          name: `k${i}`,
          expiresInDays: 30,
        }),
      );
    }
    await expect(
      createAgentApiKey(agente.id, dono(TA), {
        name: "extra",
        expiresInDays: 30,
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    await revokeAgentApiKey(agente.id, geradas[0].apiKey.id, dono(TA));
    const nova = await createAgentApiKey(agente.id, dono(TA), {
      name: "depois de revogar",
      expiresInDays: 30,
    });
    expect(nova.apiKey.status).toBe("ACTIVE");
  });
});

describe("listAgentApiKeys", () => {
  it("nunca devolve hash nem segredo", async () => {
    const agente = await usuario();
    const { key } = await createAgentApiKey(agente.id, dono(TA), {
      name: "k",
      expiresInDays: 30,
    });

    const lista = await listAgentApiKeys(agente.id, dono(TA));

    expect(lista).toHaveLength(1);
    expect(Object.keys(lista[0]).sort()).toEqual(
      [
        "createdAt",
        "expiresAt",
        "id",
        "lastUsedAt",
        "name",
        "prefix",
        "revokedAt",
        "status",
      ].sort(),
    );
    expect(JSON.stringify(lista)).not.toContain(key);
    expect(JSON.stringify(lista)).not.toContain(hashApiKey(key));
  });
});

describe("revokeAgentApiKey", () => {
  it("revoga uma vez, é idempotente e audita só a primeira", async () => {
    const agente = await usuario();
    const { apiKey } = await createAgentApiKey(agente.id, dono(TA), {
      name: "k",
      expiresInDays: 30,
    });

    const primeira = await revokeAgentApiKey(agente.id, apiKey.id, dono(TA));
    const segunda = await revokeAgentApiKey(agente.id, apiKey.id, dono(TA));

    expect(primeira.status).toBe("REVOKED");
    expect(segunda.revokedAt).toBe(primeira.revokedAt);
    expect(
      await prisma.userActivityEvent.count({
        where: { tenantId: TA, type: "API_KEY_REVOKED", entityId: agente.id },
      }),
    ).toBe(1);
  });

  it("chave de outro agente não é revogada por engano (404)", async () => {
    const a = await usuario();
    const b = await usuario();
    const { apiKey } = await createAgentApiKey(b.id, dono(TA), {
      name: "de b",
      expiresInDays: 30,
    });

    await expect(
      revokeAgentApiKey(a.id, apiKey.id, dono(TA)),
    ).rejects.toBeInstanceOf(NotFoundError);
    const row = await prisma.userApiKey.findUniqueOrThrow({
      where: { id: apiKey.id },
    });
    expect(row.revokedAt).toBeNull();
  });
});
