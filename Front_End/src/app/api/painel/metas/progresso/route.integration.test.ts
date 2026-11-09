/**
 * GET /api/painel/metas/progresso (GOALS.6) — Postgres real de TESTE.
 *
 * Prova quem lê e o quê: sem sessão 401; chave de API 403; dono vê tudo o que
 * o espaço oferece; colaborador SEM Financeiro recebe só as contagens (o lote
 * não cai em 403); `canManage` só para dono/Master; tenant e espaço vêm da
 * sessão — a requisição não escolhe nada. Metas do ano corrente, na data real.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run src/app/api/painel/metas
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const cookieStore: Record<string, string> = {};
const headerStore: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => {
      cookieStore[name] = value;
    },
  }),
  headers: async () => ({
    get: (name: string) => headerStore[name.toLowerCase()] ?? null,
  }),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { generateApiKey, hashApiKey } from "@backend/lib/auth/api-key-format";
import { createGoal } from "@backend/lib/goals/repository";
import { zonedDate } from "@backend/lib/usuarios/classify-hours";
import { requireTestDatabaseUrl } from "../../../../../../../test/guard-database";
import { GET } from "./route";
import { installAgencyTenant } from "../../../../../../../test/agency-tenant";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const sufixo = randomUUID().slice(0, 8);
const TENANT_A = `metas-lote-a-${sufixo}`;
installAgencyTenant(TENANT_A);
const TENANT_B = `metas-lote-b-${sufixo}`;
const criados = { users: [] as string[] };
const AGORA = new Date();
const ANO = zonedDate(AGORA, "America/Sao_Paulo").year;
// Ano corrente: mês passado já pode estar travado, mas a criação é só em teste.
const CRIACAO = {
  actorId: "ator",
  timezone: "America/Sao_Paulo",
  now: new Date(`${ANO}-01-01T12:00:00-03:00`),
};

async function usuario(opts: {
  tenantId: string;
  role?: string;
  owner?: boolean;
  kind?: "HUMAN" | "AI";
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@metas.test`,
      password: "x",
      name: "Teste",
      role: opts.role ?? "admin",
      kind: opts.kind ?? "HUMAN",
      spaces: ["marketing", "myfamily", "solar"],
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: {
      tenantId: opts.tenantId,
      userId: user.id,
      role: opts.owner ? "owner" : "member",
      active: true,
    },
  });
  return user;
}

function sessao(
  user: { id: string; role: string } | null,
  tenantId?: string,
  space = "marketing",
) {
  for (const k of Object.keys(headerStore)) delete headerStore[k];
  cookieStore.lf_space = space;
  vi.mocked(auth).mockResolvedValue(
    (user
      ? {
          user: {
            id: user.id,
            role: user.role,
            name: "Teste",
            tenantId,
            spaces: ["marketing", "myfamily", "solar"],
          },
        }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

async function metasDoTenantA() {
  const scope = { tenantId: TENANT_A, space: "marketing" };
  for (const [metric, annualTarget] of [
    ["SALES_COUNT", 120],
    ["NEW_LEADS", 1_200],
    ["REVENUE_RECEIVED", 12_000_000],
    ["HOURS_BILLABLE", 96_000],
  ] as const) {
    await createGoal(scope, { year: ANO, metric, annualTarget }, CRIACAO);
  }
  await createGoal(
    { tenantId: TENANT_B, space: "marketing" },
    { year: ANO, metric: "PROPOSALS_SENT", annualTarget: 77 },
    CRIACAO,
  );
}

beforeEach(async () => {
  requireTestDatabaseUrl();
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  for (const k of Object.keys(headerStore)) delete headerStore[k];
  for (const id of [TENANT_A, TENANT_B]) {
    await prisma.tenant.create({ data: { id, slug: id, name: id } });
  }
  await metasDoTenantA();
});

afterEach(async () => {
  vi.restoreAllMocks();
  const tenants = [TENANT_A, TENANT_B];
  const ids = (
    await prisma.goal.findMany({
      where: { tenantId: { in: tenants } },
      select: { id: true },
    })
  ).map((g) => g.id);
  await prisma.goalRevision.deleteMany({ where: { goalId: { in: ids } } });
  await prisma.goalMonth.deleteMany({ where: { goalId: { in: ids } } });
  await prisma.goal.deleteMany({ where: { id: { in: ids } } });
  const users = criados.users.splice(0);
  await prisma.userActivityEvent.deleteMany({
    where: { tenantId: { in: tenants } },
  });
  if (users.length) {
    await prisma.financeAccessGrant.deleteMany({
      where: { userId: { in: users } },
    });
    await prisma.userApiKey.deleteMany({ where: { userId: { in: users } } });
    await prisma.tenantMembership.deleteMany({
      where: { userId: { in: users } },
    });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
  await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
});

const metricas = (json: { goals: { metric: string }[] }) =>
  json.goals.map((g) => g.metric).sort();

describe("GET /api/painel/metas/progresso", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await GET()).status).toBe(401);
  });

  it("chave de API (mesmo de agente dono): 403", async () => {
    const agent = await usuario({
      tenantId: TENANT_A,
      owner: true,
      kind: "AI",
      role: "colaborador",
    });
    vi.mocked(auth).mockResolvedValue(
      null as unknown as Awaited<ReturnType<typeof auth>>,
    );
    const { key, prefix } = generateApiKey();
    await prisma.userApiKey.create({
      data: {
        tenantId: TENANT_A,
        userId: agent.id,
        name: "teste",
        prefix,
        keyHash: hashApiKey(key),
      },
    });
    headerStore.authorization = `Bearer ${key}`;
    headerStore["x-leadforge-space"] = "marketing";
    expect((await GET()).status).toBe(403);
  });

  it("(16) dono: todas as metas do espaço e o atalho de gestão", async () => {
    const dono = await usuario({ tenantId: TENANT_A, owner: true });
    sessao({ id: dono.id, role: "admin" }, TENANT_A);
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(metricas(json)).toEqual([
      "HOURS_BILLABLE",
      "NEW_LEADS",
      "REVENUE_RECEIVED",
      "SALES_COUNT",
    ]);
    expect(json.canManage).toBe(true);
    expect(json.asOf.year).toBe(ANO);
  });

  it("(17)(18) colaborador sem Financeiro: só contagem, 200 e sem atalho de gestão", async () => {
    const colab = await usuario({ tenantId: TENANT_A, role: "colaborador" });
    sessao({ id: colab.id, role: "colaborador" }, TENANT_A);
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(metricas(json)).toEqual(["NEW_LEADS", "SALES_COUNT"]);
    expect(json.canManage).toBe(false);
    const bruto = JSON.stringify(json);
    expect(bruto).not.toContain("REVENUE_RECEIVED");
    expect(bruto).not.toContain("HOURS_BILLABLE");
  });

  it("colaborador com concessão de leitura do Financeiro vê R$ e horas", async () => {
    const colab = await usuario({ tenantId: TENANT_A, role: "colaborador" });
    await prisma.financeAccessGrant.create({
      data: {
        tenantId: TENANT_A,
        userId: colab.id,
        space: "marketing",
        capability: "READ",
        grantedById: "dono",
      },
    });
    sessao({ id: colab.id, role: "colaborador" }, TENANT_A);
    const json = await (await GET()).json();
    expect(metricas(json)).toEqual([
      "HOURS_BILLABLE",
      "NEW_LEADS",
      "REVENUE_RECEIVED",
      "SALES_COUNT",
    ]);
    expect(json.canManage).toBe(false);
  });

  it("(19)(20) o tenant e o espaço vêm da sessão: nada de outro tenant nem de outro espaço", async () => {
    // I.2: o tenant B só lê as próprias metas enquanto faz o papel da agência.
    vi.stubEnv("DEFAULT_TENANT_ID", TENANT_B);
    const dono = await usuario({ tenantId: TENANT_B, owner: true });
    sessao({ id: dono.id, role: "admin" }, TENANT_B);
    const json = await (await GET()).json();
    expect(metricas(json)).toEqual(["PROPOSALS_SENT"]);
    // Espaço ativo diferente: nenhuma meta do tenant nesse espaço.
    sessao({ id: dono.id, role: "admin" }, TENANT_B, "myfamily");
    expect((await (await GET()).json()).goals).toEqual([]);
  });

  it("espaço Particular: lista vazia e sem atalho de gestão", async () => {
    const dono = await usuario({ tenantId: TENANT_A, owner: true });
    sessao({ id: dono.id, role: "admin" }, TENANT_A, "particular");
    const json = await (await GET()).json();
    expect(json.goals).toEqual([]);
    expect(json.canManage).toBe(false);
  });
});
