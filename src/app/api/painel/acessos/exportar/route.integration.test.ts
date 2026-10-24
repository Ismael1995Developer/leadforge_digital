/**
 * Exportação do Cofre — Postgres real.
 *
 * Aqui se prova quem NÃO exporta e o que NÃO sai no arquivo. É a rota mais
 * sensível do sistema: ela devolve segredo de cliente decifrado.
 *
 * Como rodar localmente:
 *   npm run test -- acessos/exportar/route.integration
 */

// A cripto do Cofre exige chave no ambiente e o CI só define as URLs do
// banco — sem isto, `encryptSecret` lança antes do primeiro `expect`. Valor
// de teste para banco efêmero, nunca uma chave real: produção continua
// usando ACCESS_VAULT_KEY do ambiente. `??=` respeita quem já tiver a sua.
process.env.ACCESS_VAULT_KEY ??= "chave-de-teste-do-cofre-no-ci";

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {} }),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
  };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { encryptSecret } from "@backend/lib/acessos/crypto";
import { POST } from "./route";

const sufixo = randomUUID().slice(0, 8);
const TENANT_A = `vault-a-${sufixo}`;
const TENANT_B = `vault-b-${sufixo}`;
const SEGREDO_A = "SenhaDoTenantA-NaoVaza";
const SEGREDO_B = "SenhaDoTenantB-NaoVaza";

const criados = {
  users: [] as string[],
  tenants: [] as string[],
  acessos: [] as string[],
};

async function tenant(id: string) {
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  criados.tenants.push(id);
}

async function usuario(opts: {
  role?: string;
  master?: boolean;
  membership?: { tenantId: string; role: string };
  loginHaHoras?: number;
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Teste",
      role: opts.role ?? "admin",
      isMasterAdmin: opts.master ?? false,
      lastLoginAt: new Date(
        Date.now() - (opts.loginHaHoras ?? 0) * 3600 * 1000,
      ),
    },
  });
  criados.users.push(user.id);
  if (opts.membership) {
    await prisma.tenantMembership.create({
      data: {
        tenantId: opts.membership.tenantId,
        userId: user.id,
        role: opts.membership.role,
        active: true,
      },
    });
  }
  return user;
}

async function acesso(tenantId: string, segredo: string, platform: string) {
  const a = await prisma.clientAccess.create({
    data: {
      tenantId,
      space: "marketing",
      platform,
      identifier: "login@exemplo.test",
      status: "ACTIVE",
      secretEnc: encryptSecret(segredo),
    },
  });
  criados.acessos.push(a.id);
  return a;
}

function sessao(user: { id: string; role: string } | null, tenantId?: string) {
  vi.mocked(auth).mockResolvedValue(
    (user
      ? { user: { id: user.id, role: user.role, name: "Teste", tenantId } }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const req = (body: Record<string, unknown>) =>
  new NextRequest("http://localhost/api/painel/acessos/exportar", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  await tenant(TENANT_A);
  await tenant(TENANT_B);
  await acesso(TENANT_A, SEGREDO_A, "Meta Ads");
  await acesso(TENANT_B, SEGREDO_B, "Google Ads");
});

afterEach(async () => {
  const u = criados.users.splice(0);
  const t = criados.tenants.splice(0);
  const a = criados.acessos.splice(0);
  if (a.length)
    await prisma.clientAccess.deleteMany({ where: { id: { in: a } } });
  if (u.length) {
    await prisma.userActivityEvent.deleteMany({ where: { userId: { in: u } } });
    await prisma.tenantMembership.deleteMany({ where: { userId: { in: u } } });
    await prisma.user.deleteMany({ where: { id: { in: u } } });
  }
  if (t.length) {
    await prisma.userActivityEvent.deleteMany({
      where: { tenantId: { in: t } },
    });
    await prisma.tenant.deleteMany({ where: { id: { in: t } } });
  }
  vi.restoreAllMocks();
});

describe("quem não exporta", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await POST(req({}))).status).toBe(401);
  });

  it("colaborador: 403", async () => {
    const user = await usuario({
      role: "colaborador",
      membership: { tenantId: TENANT_A, role: "member" },
    });
    sessao({ id: user.id, role: "colaborador" }, TENANT_A);
    expect((await POST(req({}))).status).toBe(403);
  });

  it("administrador operacional sem propriedade: 403", async () => {
    const user = await usuario({
      membership: { tenantId: TENANT_A, role: "member" },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    expect((await POST(req({}))).status).toBe(403);
  });

  it("dono com login ANTIGO é barrado — exportar segredo exige sessão recente", async () => {
    const user = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
      loginHaHoras: 48,
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    const res = await POST(req({ includeSecrets: true, confirmSecrets: true }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("entre de novo");
  });

  it("com senhas SEM a confirmação extra: 400", async () => {
    const user = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    const res = await POST(req({ includeSecrets: true }));
    expect(res.status).toBe(400);
  });
});

describe("exportação do dono da conta", () => {
  async function exportar(body: Record<string, unknown>) {
    const user = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    const res = await POST(req(body));
    return { user, res, json: await res.json() };
  }

  it("com senhas: devolve arquivo cifrado e a senha do arquivo", async () => {
    const { res, json } = await exportar({
      includeSecrets: true,
      confirmSecrets: true,
    });
    expect(res.status).toBe(200);
    expect(json.count).toBe(1);
    expect(json.filePassword).toMatch(/^[A-Z2-9-]{20,}$/);
    expect(json.fileName).toMatch(/\.zip$/);

    // O segredo NÃO pode ser legível nos bytes do arquivo.
    const zip = Buffer.from(json.fileBase64, "base64");
    expect(zip.toString("latin1")).not.toContain(SEGREDO_A);
    expect(zip.toString("latin1")).not.toContain("xl/workbook.xml");
  });

  it("resposta sensível nunca vai para cache", async () => {
    const { res } = await exportar({
      includeSecrets: true,
      confirmSecrets: true,
    });
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("sem senhas: exporta e o arquivo não tem a coluna", async () => {
    const { res, json } = await exportar({ includeSecrets: false });
    expect(res.status).toBe(200);
    expect(json.includeSecrets).toBe(false);
    expect(
      Buffer.from(json.fileBase64, "base64").toString("latin1"),
    ).not.toContain(SEGREDO_A);
  });
});

describe("isolamento entre tenants", () => {
  it("o dono do tenant A não exporta o segredo do tenant B", async () => {
    const dono = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    sessao({ id: dono.id, role: "admin" }, TENANT_A);
    const res = await POST(req({ includeSecrets: true, confirmSecrets: true }));
    const json = await res.json();

    // Só o registro do próprio tenant entrou.
    expect(json.count).toBe(1);
    const zip = Buffer.from(json.fileBase64, "base64").toString("latin1");
    expect(zip).not.toContain(SEGREDO_B);
    expect(zip).not.toContain("Google Ads");
  });
});

describe("auditoria", () => {
  it("registra a exportação sem NUNCA guardar senha", async () => {
    const dono = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    sessao({ id: dono.id, role: "admin" }, TENANT_A);
    const res = await POST(req({ includeSecrets: true, confirmSecrets: true }));
    const { filePassword } = await res.json();

    const eventos = await prisma.userActivityEvent.findMany({
      where: { tenantId: TENANT_A, type: "VAULT_EXPORTED" },
    });
    expect(eventos).toHaveLength(1);
    expect(eventos[0].userId).toBe(dono.id);

    const trilha = JSON.stringify(eventos[0]);
    // Nem a senha do cofre, nem a senha do ARQUIVO entram na trilha.
    expect(trilha).not.toContain(SEGREDO_A);
    expect(trilha).not.toContain(filePassword);
    // Mas o essencial está lá: quantos registros e se levava senha.
    expect(trilha).toContain("registros");
    expect(trilha).toContain("comSenhas");
  });
});
