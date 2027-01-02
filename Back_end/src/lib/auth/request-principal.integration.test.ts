/**
 * Chave de API de agente de IA → quem chama. Postgres real, sem mock de
 * Prisma: cada condição que invalida a chave é provada contra o banco.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- auth/request-principal.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { TooManyRequestsError } from "@backend/lib/api-errors";
import { generateApiKey, hashApiKey } from "./api-key-format";
import {
  API_KEY_RATE_LIMIT,
  resolveApiKeyPrincipal,
} from "./request-principal";

const sfx = randomUUID().slice(0, 8);
const TA = `prc-a-${sfx}`;
const TB = `prc-b-${sfx}`;

const criados = { users: [] as string[], tenants: [] as string[] };

async function agenteComChave(
  opts: {
    kind?: "HUMAN" | "AI";
    role?: string;
    active?: boolean;
    membershipActive?: boolean;
    keyTenant?: string;
    expiresAt?: Date | null;
    revokedAt?: Date | null;
    spaces?: string[];
  } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@principal.test`,
      password: "x",
      name: "Agente Teste",
      role: opts.role ?? "colaborador",
      kind: opts.kind ?? "AI",
      active: opts.active ?? true,
      spaces: opts.spaces ?? ["marketing"],
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: {
      tenantId: TA,
      userId: user.id,
      role: "member",
      active: opts.membershipActive ?? true,
    },
  });
  const { key, prefix } = generateApiKey();
  const row = await prisma.userApiKey.create({
    data: {
      tenantId: opts.keyTenant ?? TA,
      userId: user.id,
      name: "teste",
      prefix,
      keyHash: hashApiKey(key),
      expiresAt: opts.expiresAt ?? null,
      revokedAt: opts.revokedAt ?? null,
    },
  });
  return { user, key, row, header: `Bearer ${key}` };
}

beforeEach(async () => {
  for (const id of [TA, TB]) {
    await prisma.tenant.create({ data: { id, slug: id, name: id } });
    criados.tenants.push(id);
  }
});

afterEach(async () => {
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

describe("resolveApiKeyPrincipal — chave válida", () => {
  it("vira o agente, no tenant DA CHAVE, com os espaços dele", async () => {
    const { user, header } = await agenteComChave({
      spaces: ["marketing", "solar"],
    });

    const p = await resolveApiKeyPrincipal(header);

    expect(p).toEqual({
      id: user.id,
      email: user.email,
      name: user.name,
      role: "colaborador",
      spaces: ["marketing", "solar"],
      whatsappSpaces: [],
      tenantId: TA,
      via: "api-key",
      // Id da linha, para a trilha. A chave e o hash nunca saem daqui.
      apiKeyId: expect.any(String),
    });
    const row = await prisma.userApiKey.findUniqueOrThrow({
      where: { id: p!.apiKeyId },
    });
    expect(row.userId).toBe(user.id);
    expect(JSON.stringify(p)).not.toContain(row.keyHash);
  });

  it("papel é SEMPRE colaborador — mesmo que o banco diga admin", async () => {
    const { header } = await agenteComChave({ role: "admin" });
    const p = await resolveApiKeyPrincipal(header);
    expect(p?.role).toBe("colaborador");
  });
});

describe("resolveApiKeyPrincipal — chave que não vale é ninguém (null)", () => {
  it("revogada", async () => {
    const { header } = await agenteComChave({ revokedAt: new Date() });
    expect(await resolveApiKeyPrincipal(header)).toBeNull();
  });

  it("expirada", async () => {
    const { header } = await agenteComChave({
      expiresAt: new Date(Date.now() - 1000),
    });
    expect(await resolveApiKeyPrincipal(header)).toBeNull();
  });

  it("agente desativado", async () => {
    const { header } = await agenteComChave({ active: false });
    expect(await resolveApiKeyPrincipal(header)).toBeNull();
  });

  it("pessoa (HUMAN) com chave gravada direto no banco", async () => {
    const { header } = await agenteComChave({ kind: "HUMAN" });
    expect(await resolveApiKeyPrincipal(header)).toBeNull();
  });

  it("vínculo com o tenant revogado", async () => {
    const { header } = await agenteComChave({ membershipActive: false });
    expect(await resolveApiKeyPrincipal(header)).toBeNull();
  });

  it("chave de um tenant em que o agente não é membro", async () => {
    const { header } = await agenteComChave({ keyTenant: TB });
    expect(await resolveApiKeyPrincipal(header)).toBeNull();
  });

  it("tenant desativado", async () => {
    const { header } = await agenteComChave();
    await prisma.tenant.update({ where: { id: TA }, data: { active: false } });
    expect(await resolveApiKeyPrincipal(header)).toBeNull();
  });

  it("mesmo prefixo, segredo errado", async () => {
    const { key } = await agenteComChave();
    const adulterada = `${key.slice(0, -1)}${key.endsWith("A") ? "B" : "A"}`;
    expect(await resolveApiKeyPrincipal(`Bearer ${adulterada}`)).toBeNull();
  });

  it("header ausente, sem Bearer ou fora do formato", async () => {
    const { key } = await agenteComChave();
    expect(await resolveApiKeyPrincipal(null)).toBeNull();
    expect(await resolveApiKeyPrincipal(key)).toBeNull();
    expect(await resolveApiKeyPrincipal("Bearer lfk_curta")).toBeNull();
    expect(await resolveApiKeyPrincipal(`Basic ${key}`)).toBeNull();
  });
});

describe("resolveApiKeyPrincipal — uso", () => {
  it("lastUsedAt: gravado ao contar uso, no máximo 1x por minuto; tenant/espaço não contam", async () => {
    const { header, row } = await agenteComChave();
    const t0 = new Date();

    await resolveApiKeyPrincipal(header); // sem countUsage
    expect(
      (await prisma.userApiKey.findUniqueOrThrow({ where: { id: row.id } }))
        .lastUsedAt,
    ).toBeNull();

    await resolveApiKeyPrincipal(header, { countUsage: true, now: t0 });
    await resolveApiKeyPrincipal(header, {
      countUsage: true,
      now: new Date(t0.getTime() + 30_000),
    });
    expect(
      (await prisma.userApiKey.findUniqueOrThrow({ where: { id: row.id } }))
        .lastUsedAt,
    ).toEqual(t0);

    const t2 = new Date(t0.getTime() + 61_000);
    await resolveApiKeyPrincipal(header, { countUsage: true, now: t2 });
    expect(
      (await prisma.userApiKey.findUniqueOrThrow({ where: { id: row.id } }))
        .lastUsedAt,
    ).toEqual(t2);
  });

  it(`limite de ${API_KEY_RATE_LIMIT.max} requisições por minuto por chave → 429`, async () => {
    const { header } = await agenteComChave();
    for (let i = 0; i < API_KEY_RATE_LIMIT.max; i++) {
      await resolveApiKeyPrincipal(header, { countUsage: true });
    }
    await expect(
      resolveApiKeyPrincipal(header, { countUsage: true }),
    ).rejects.toBeInstanceOf(TooManyRequestsError);
    // Sem contar uso (tenant/espaço da mesma requisição), não é barrado.
    expect(await resolveApiKeyPrincipal(header)).not.toBeNull();
  });
});
