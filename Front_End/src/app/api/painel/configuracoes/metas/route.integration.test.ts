/**
 * Rotas de administração de metas (GOALS.2) — Postgres real de TESTE.
 *
 * Prova quem NÃO administra (sem sessão, colaborador, admin operacional,
 * chave de API — mesmo de agente dono), que o corpo é `.strict()`, que id
 * fora do tenant ou do espaço ativo é 404 e que não existe DELETE. As metas
 * são do ano que vem: nenhum mês travado por data, nada depende do dia em
 * que o teste roda.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run src/app/api/painel/configuracoes/metas/route.integration
 */

import { randomUUID } from "crypto";
import { NextRequest } from "next/server";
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
import { zonedDate } from "@backend/lib/usuarios/classify-hours";
import { requireTestDatabaseUrl } from "../../../../../../../test/guard-database";
import * as colecao from "./route";
import * as item from "./[id]/route";
import { POST as arquivar } from "./[id]/arquivar/route";
import { GET as historico } from "./[id]/historico/route";
import { GET as progresso } from "./[id]/progresso/route";
import { installAgencyTenant } from "../../../../../../../test/agency-tenant";

const sufixo = randomUUID().slice(0, 8);
const TENANT_A = `metas-a-${sufixo}`;
installAgencyTenant(TENANT_A);
const TENANT_B = `metas-b-${sufixo}`;
const ANO = new Date().getUTCFullYear() + 1;
const criados = { users: [] as string[] };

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

async function dono(tenantId = TENANT_A, space = "marketing") {
  const user = await usuario({ tenantId, owner: true });
  sessao({ id: user.id, role: "admin" }, tenantId, space);
  return user;
}

/** Chamada pela chave de um agente que é DONO do tenant — ainda assim recusada. */
async function chaveDeAgenteDono() {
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
}

const URL_BASE = "http://localhost/api/painel/configuracoes/metas";
const req = (path: string, method: string, body?: unknown) =>
  new NextRequest(`${URL_BASE}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body:
      body === undefined
        ? undefined
        : typeof body === "string"
          ? body
          : JSON.stringify(body),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function criarMeta(body: Record<string, unknown> = {}) {
  const res = await colecao.POST(
    req("", "POST", {
      year: ANO,
      metric: "SALES_COUNT",
      annualTarget: 120,
      ...body,
    }),
  );
  return { res, json: await res.json() };
}

beforeEach(async () => {
  requireTestDatabaseUrl();
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  for (const k of Object.keys(headerStore)) delete headerStore[k];
  for (const id of [TENANT_A, TENANT_B]) {
    await prisma.tenant.create({ data: { id, slug: id, name: id } });
  }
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
    await prisma.userApiKey.deleteMany({ where: { userId: { in: users } } });
    await prisma.tenantMembership.deleteMany({
      where: { userId: { in: users } },
    });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
  await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
});

describe("quem não administra metas", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await colecao.GET(req("", "GET"))).status).toBe(401);
    expect((await criarMeta()).res.status).toBe(401);
  });

  it("colaborador e admin operacional sem propriedade: 403", async () => {
    const colaborador = await usuario({
      tenantId: TENANT_A,
      role: "colaborador",
    });
    sessao({ id: colaborador.id, role: "colaborador" }, TENANT_A);
    expect((await colecao.GET(req("", "GET"))).status).toBe(403);
    expect((await criarMeta()).res.status).toBe(403);

    const admin = await usuario({ tenantId: TENANT_A });
    sessao({ id: admin.id, role: "admin" }, TENANT_A);
    expect((await criarMeta()).res.status).toBe(403);
  });

  it("(15) chave de API — mesmo de agente dono — não escreve nem lê", async () => {
    await dono();
    const { json } = await criarMeta();
    const id = json.goal.id as string;

    await chaveDeAgenteDono();
    expect((await criarMeta()).res.status).toBe(403);
    expect(
      (
        await item.PATCH(
          req(`/${id}`, "PATCH", { version: 1, annualTarget: 1 }),
          params(id),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await arquivar(
          req(`/${id}/arquivar`, "POST", { version: 1 }),
          params(id),
        )
      ).status,
    ).toBe(403);
    expect((await colecao.GET(req("", "GET"))).status).toBe(403);
    expect(await prisma.goal.count({ where: { tenantId: TENANT_A } })).toBe(1);
  });

  it("espaço sem metas (Particular): 400", async () => {
    await dono(TENANT_A, "particular");
    expect((await criarMeta()).res.status).toBe(400);
  });
});

describe("dono da conta", () => {
  it("cria, lê com os 12 meses, edita com versão e arquiva — histórico completo", async () => {
    await dono();
    const { res, json } = await criarMeta({ reason: "plano anual" });
    expect(res.status).toBe(201);
    const id = json.goal.id as string;
    expect(json.goal).toMatchObject({
      year: ANO,
      metric: "SALES_COUNT",
      unit: "COUNT",
      annualTarget: 120,
      version: 1,
    });
    expect(json.goal.months).toHaveLength(12);

    const lista = await (await colecao.GET(req(`?year=${ANO}`, "GET"))).json();
    expect(lista.goals.map((g: { id: string }) => g.id)).toEqual([id]);
    // Métricas do espaço pelos módulos dele e o ano no fuso da empresa.
    expect(lista.metrics.map((m: { metric: string }) => m.metric)).toEqual([
      "REVENUE_RECEIVED",
      "SALES_COUNT",
      "NEW_LEADS",
      "PROPOSALS_SENT",
      "HOURS_BILLABLE",
      "BILLABLE_VALUE",
    ]);
    expect(lista.currentYear).toBe(zonedDate(new Date(), lista.timeZone).year);

    const detalhe = await item.GET(req(`/${id}`, "GET"), params(id));
    expect((await detalhe.json()).goal.months).toHaveLength(12);

    const editada = await item.PATCH(
      req(`/${id}`, "PATCH", { version: 1, annualTarget: 240 }),
      params(id),
    );
    expect(editada.status).toBe(200);
    expect((await editada.json()).goal).toMatchObject({
      version: 2,
      annualTarget: 240,
    });

    const velha = await item.PATCH(
      req(`/${id}`, "PATCH", { version: 1, annualTarget: 360 }),
      params(id),
    );
    expect(velha.status).toBe(409);

    const arquivada = await arquivar(
      req(`/${id}/arquivar`, "POST", { version: 2, reason: "trocar métrica" }),
      params(id),
    );
    expect(arquivada.status).toBe(200);
    expect((await (await colecao.GET(req("", "GET"))).json()).goals).toEqual(
      [],
    );
    expect(
      (await (await colecao.GET(req("?includeArchived=true", "GET"))).json())
        .goals,
    ).toHaveLength(1);

    const trilha = await (
      await historico(req(`/${id}/historico`, "GET"), params(id))
    ).json();
    expect(trilha.revisions.map((r: { kind: string }) => r.kind)).toEqual([
      "CREATED",
      "TARGET_CHANGED",
      "ARCHIVED",
    ]);
    expect(trilha.revisions[0].reason).toBe("plano anual");
    // O nome de quem alterou vem pronto: a tela nunca mostra id.
    expect(trilha.revisions[0].changedByName).toBe("Teste");
  });

  it("corpo com tenantId/space/createdById ou JSON inválido: 400; métrica fora da allowlist: 400", async () => {
    await dono();
    for (const extra of [
      { tenantId: TENANT_B },
      { space: "solar" },
      { createdById: "outro" },
      { realizedAtClose: 1 },
    ]) {
      expect((await criarMeta(extra)).res.status).toBe(400);
    }
    expect((await criarMeta({ metric: "MRR" })).res.status).toBe(400);
    expect((await colecao.POST(req("", "POST", "{nao-json"))).status).toBe(400);
    expect(
      await prisma.goal.count({
        where: { tenantId: { in: [TENANT_A, TENANT_B] } },
      }),
    ).toBe(0);
  });

  it("mesma métrica e ano no espaço: 409", async () => {
    await dono();
    expect((await criarMeta()).res.status).toBe(201);
    expect((await criarMeta()).res.status).toBe(409);
  });

  it("não existe DELETE — arquivar é a única saída", () => {
    expect("DELETE" in colecao).toBe(false);
    expect("DELETE" in item).toBe(false);
  });
});

describe("IDOR — id fora do escopo é 404", () => {
  it("outro tenant", async () => {
    // I.2: só a agência atende estas rotas; o tenant B cria a meta enquanto
    // faz o papel da agência e depois volta a ser o outro tenant.
    vi.stubEnv("DEFAULT_TENANT_ID", TENANT_B);
    await dono(TENANT_B);
    const id = (await criarMeta()).json.goal.id as string;
    vi.stubEnv("DEFAULT_TENANT_ID", TENANT_A);
    await dono(TENANT_A);
    expect((await item.GET(req(`/${id}`, "GET"), params(id))).status).toBe(404);
    expect(
      (
        await item.PATCH(
          req(`/${id}`, "PATCH", { version: 1, annualTarget: 1 }),
          params(id),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await arquivar(
          req(`/${id}/arquivar`, "POST", { version: 1 }),
          params(id),
        )
      ).status,
    ).toBe(404);
    expect(
      (await historico(req(`/${id}/historico`, "GET"), params(id))).status,
    ).toBe(404);
    expect(await prisma.goal.findUnique({ where: { id } })).toMatchObject({
      version: 1,
      annualTarget: 120,
      archivedAt: null,
    });
  });

  it("mesmo tenant, outro espaço ativo", async () => {
    const owner = await dono(TENANT_A, "marketing");
    const id = (await criarMeta()).json.goal.id as string;

    sessao({ id: owner.id, role: "admin" }, TENANT_A, "myfamily");
    expect((await item.GET(req(`/${id}`, "GET"), params(id))).status).toBe(404);
    expect(
      (
        await item.PATCH(
          req(`/${id}`, "PATCH", { version: 1, annualTarget: 1 }),
          params(id),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await arquivar(
          req(`/${id}/arquivar`, "POST", { version: 1 }),
          params(id),
        )
      ).status,
    ).toBe(404);
    expect((await (await colecao.GET(req("", "GET"))).json()).goals).toEqual(
      [],
    );
  });
});

describe("GET /[id]/progresso — prévia só para o dono", () => {
  const ver = (id: string, query = "") =>
    progresso(req(`/${id}/progresso${query}`, "GET"), params(id));

  it("dono vê só agregados da meta; mês e métrica nunca vêm de fora", async () => {
    await dono();
    const id = (await criarMeta()).json.goal.id as string;
    const res = await ver(id);
    expect(res.status).toBe(200);
    const { progress } = await res.json();
    // Meta do ano que vem: ainda não começou, o mês padrão é janeiro.
    expect(progress.asOf.yearState).toBe("NOT_STARTED");
    expect(progress.goal).toMatchObject({ id, metric: "SALES_COUNT" });
    expect(progress.month).toMatchObject({
      month: 1,
      originalTarget: 10,
      realized: 0,
      source: "LIVE",
    });
    expect(JSON.stringify(progress)).not.toMatch(
      /clientId|dealId|invoice|proposalId|tenantId/i,
    );
    expect((await ver(id, "?month=6")).status).toBe(200);
    for (const query of ["?month=13", "?month=0", "?metric=REVENUE_RECEIVED"]) {
      expect((await ver(id, query)).status).toBe(400);
    }
  });

  it("chave de API (mesmo de agente dono): 403", async () => {
    await dono();
    const id = (await criarMeta()).json.goal.id as string;
    await chaveDeAgenteDono();
    expect((await ver(id)).status).toBe(403);
  });

  it("outro tenant ou outro espaço: 404", async () => {
    // I.2: só a agência atende estas rotas; o tenant B cria a meta enquanto
    // faz o papel da agência e depois volta a ser o outro tenant.
    vi.stubEnv("DEFAULT_TENANT_ID", TENANT_B);
    await dono(TENANT_B);
    const id = (await criarMeta()).json.goal.id as string;
    vi.stubEnv("DEFAULT_TENANT_ID", TENANT_A);
    await dono(TENANT_A);
    expect((await ver(id)).status).toBe(404);

    const owner = await dono(TENANT_A, "marketing");
    const proprio = (await criarMeta({ metric: "NEW_LEADS" })).json.goal
      .id as string;
    sessao({ id: owner.id, role: "admin" }, TENANT_A, "myfamily");
    expect((await ver(proprio)).status).toBe(404);
  });
});
