/**
 * Feature-017.7 — homologação do Ciclo 6, no Postgres de teste.
 *
 * 1. Varredura de TODAS as rotas Nest de painel (lidas dos controllers, não de
 *    uma lista escrita à mão) × {SaaS A, SaaS B, chave de API SaaS, conta sem
 *    vínculo}: rota fora da lista de opt-in → 403; rota liberada → nunca 401
 *    para a sessão SaaS e sempre 403 para chave de API e conta sem vínculo.
 * 2. Rotas Next de painel: todas chamam um guard reconhecido ou estão na lista.
 * 3. Percurso A × B × agência pelos domínios liberados.
 * 4. Sombra sem falso positivo, com os números REAIS do plano Free.
 * 5. Matriz cron × tenant.
 *
 *   npx vitest run Back_end/src/saas-signup/homologacao-ciclo6.integration.test.ts
 */
import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { requireTestDatabaseUrl } from "../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado dentro do backend NestJS");
  }),
}));
vi.mock("@backend/lib/saas-catalog/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/saas-catalog/repository")
  >()),
  loadEffectiveRights: vi.fn(),
}));

import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import { generateApiKey, hashApiKey } from "@backend/lib/auth/api-key-format";
import {
  reconcileMissingKickoffTasks,
  listActiveTenantIds,
} from "@backend/lib/comercial/reconciliacao";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { resolveEffectiveRights } from "@backend/lib/saas-catalog/resolve";
import { internalFlowOfferSnapshot } from "@backend/lib/saas-signup/internal-offer";
import { AGENCY_BLOCKED_MESSAGE } from "@backend/lib/saas-signup/guard";
import { AppModule } from "../app.module";

const SEGREDO = "segredo-homologacao-ciclo6-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
const modoOriginal = process.env.SAAS_ENTITLEMENTS_MODE;
const uploadOriginal = process.env.UPLOAD_DIR;
const AGENCIA = "leadforge";
const RUN = `hm${Date.now()}`;
const RAIZ = process.cwd();

let app: INestApplication;
let volume = "";
const userIds: string[] = [];
const tenantIds: string[] = [];

// ── descoberta das rotas ────────────────────────────────────────────────────

interface Rota {
  metodo: "get" | "post" | "put" | "patch" | "delete";
  url: string;
  liberada: boolean;
  origem: string;
}

function controllers(dir: string, saida: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome);
    if (statSync(p).isDirectory()) controllers(p, saida);
    else if (nome.endsWith(".controller.ts")) saida.push(p);
  }
  return saida;
}

const HTTP = /@(Get|Post|Put|Patch|Delete)\(\s*(?:["'`]([^"'`]*)["'`])?\s*\)/g;
const ASSINATURA = /async\s+([A-Za-z0-9_]+)\s*\(/g;

/**
 * Lê os controllers (normalizando CRLF) e, para cada decorador HTTP, acha a
 * assinatura do handler que vem depois e se há `@TenantScoped()` entre a
 * assinatura do handler ANTERIOR e a deste. Aguenta decorador com parênteses
 * aninhados (`@UseInterceptors(FileInterceptor(...))`).
 */
function rotasDoCodigo(): Rota[] {
  const rotas: Rota[] = [];
  for (const arquivo of controllers(join(RAIZ, "Back_end", "src"))) {
    const fonte = readFileSync(arquivo, "utf8").replace(/\r\n/g, "\n");
    const base = /@Controller\(\s*["'`]([^"'`]*)["'`]\s*\)/.exec(fonte)?.[1];
    if (!base?.startsWith("api/painel")) continue;
    const assinaturas = [...fonte.matchAll(ASSINATURA)].map((m) => ({
      nome: m[1]!,
      pos: m.index!,
    }));
    for (const m of fonte.matchAll(HTTP)) {
      const depois = assinaturas.find((a) => a.pos > m.index!);
      if (!depois) continue;
      const anterior = [...assinaturas].reverse().find((a) => a.pos < m.index!);
      const trecho = fonte.slice(anterior?.pos ?? 0, depois.pos);
      const sufixo = m[2] ? `/${m[2]}` : "";
      rotas.push({
        metodo: m[1]!.toLowerCase() as Rota["metodo"],
        url: `/${base}${sufixo}`
          .replace(/\/+/g, "/")
          .replace(/:[A-Za-z]+/g, "x"),
        liberada: /@TenantScoped\(\)/.test(trecho),
        origem: `${arquivo.replace(RAIZ, "").replace(/\\/g, "/").replace(/^\//, "")}#${depois.nome}`,
      });
    }
  }
  return rotas;
}

const ROTAS = rotasDoCodigo();

// ── fixtures ────────────────────────────────────────────────────────────────

async function tenantSaas(rotulo: string) {
  const id = `${RUN}-${rotulo}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  tenantIds.push(id);
  await prisma.saasOrganization.create({
    data: { name: `org ${id}`, tenantId: id },
  });
  return id;
}

async function pessoa(
  rotulo: string,
  tenantId: string | null,
  role = "owner",
  kind: "HUMAN" | "AI" = "HUMAN",
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}-${rotulo}.test`,
      password: "x",
      name: `${RUN} ${rotulo}`,
      role: "colaborador",
      kind,
      spaces: ["marketing"],
    },
  });
  userIds.push(user.id);
  if (tenantId) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: user.id, role, active: true },
    });
  }
  return user.id;
}

async function cookie(userId: string) {
  const valor = await encode({
    token: { id: userId },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return `authjs.session-token=${valor}; lf_space=marketing`;
}

let TA = "";
let TB = "";
let cookieA = "";
let cookieB = "";
let cookieSolto = "";
let cookieAgencia = "";
let chaveSaas = "";
let chaveAgencia = "";
let cookieAdminAgencia = "";
let cookieMaster = "";
let cookieRascunho = "";
let baseAgencia: Record<string, number> = {};

/** Linhas da agência (tenant fixo) e contas que não são desta suíte. */
async function contagensAgencia(): Promise<Record<string, number>> {
  const t = { tenantId: AGENCIA };
  const [
    deal,
    task,
    invoice,
    payment,
    client,
    contract,
    contact,
    file,
    tenants,
  ] = await Promise.all([
    prisma.deal.count({ where: t }),
    prisma.task.count({ where: t }),
    prisma.invoice.count({ where: t }),
    prisma.payment.count({ where: t }),
    prisma.client.count({ where: t }),
    prisma.contract.count({ where: t }),
    prisma.crmContact.count({ where: t }),
    prisma.spaceFile.count({ where: t }),
    prisma.tenant.count({ where: { id: { notIn: tenantIds } } }),
  ]);
  const users = await prisma.user.count({
    where: {
      id: { notIn: userIds },
      NOT: { email: { endsWith: `@novo-${RUN}.test` } },
    },
  });
  return {
    deal,
    task,
    invoice,
    payment,
    client,
    contract,
    contact,
    file,
    tenants,
    users,
  };
}

beforeAll(async () => {
  volume = await fs.mkdtemp(path.join(os.tmpdir(), "homolog-saas-"));
  process.env.UPLOAD_DIR = volume;
  process.env.AUTH_SECRET = SEGREDO;
  TA = await tenantSaas("a");
  TB = await tenantSaas("b");
  cookieA = await cookie(await pessoa("a", TA));
  cookieB = await cookie(await pessoa("b", TB));
  cookieSolto = await cookie(await pessoa("solto", null));
  cookieAgencia = await cookie(await pessoa("agencia", AGENCIA, "member"));
  // Atores da agência (admin e Master) e a conta de cadastro/Hub ainda sem tenant.
  const idAdmin = await pessoa("admin-agencia", AGENCIA, "admin");
  await prisma.user.update({ where: { id: idAdmin }, data: { role: "admin" } });
  cookieAdminAgencia = await cookie(idAdmin);
  const idMaster = await pessoa("master", AGENCIA, "admin");
  await prisma.user.update({
    where: { id: idMaster },
    data: { role: "admin", isMasterAdmin: true },
  });
  cookieMaster = await cookie(idMaster);
  const idRascunho = await pessoa("rascunho", null);
  await prisma.saasSignupDraft.create({
    data: {
      userId: idRascunho,
      organizationName: `org ${RUN} rascunho`,
      productKey: "leadforge_flow",
    },
  });
  cookieRascunho = await cookie(idRascunho);
  const agente = await pessoa("agente", TA, "member", "AI");
  const { key, prefix } = generateApiKey();
  await prisma.userApiKey.create({
    data: {
      tenantId: TA,
      userId: agente,
      name: "sonda",
      prefix,
      keyHash: hashApiKey(key),
    },
  });
  chaveSaas = `Bearer ${key}`;
  // Agente de IA da agência: a chave dele continua entrando (não é do SaaS).
  const agenteAgencia = await pessoa("agente-agencia", AGENCIA, "member", "AI");
  const par = generateApiKey();
  await prisma.userApiKey.create({
    data: {
      tenantId: AGENCIA,
      userId: agenteAgencia,
      name: "sonda-agencia",
      prefix: par.prefix,
      keyHash: hashApiKey(par.key),
    },
  });
  chaveAgencia = `Bearer ${par.key}`;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
  baseAgencia = await contagensAgencia();
}, 120_000);

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
  if (uploadOriginal === undefined) delete process.env.UPLOAD_DIR;
  else process.env.UPLOAD_DIR = uploadOriginal;
  if (modoOriginal === undefined) delete process.env.SAAS_ENTITLEMENTS_MODE;
  else process.env.SAAS_ENTITLEMENTS_MODE = modoOriginal;
  await fs.rm(volume, { recursive: true, force: true });
  await prisma.task.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.deal.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.crmContact.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.spaceFile.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.pipeline.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.commercialFlowEvent.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.userApiKey.deleteMany({ where: { userId: { in: userIds } } });
  const criados = await prisma.user.findMany({
    where: { email: { endsWith: `@novo-${RUN}.test` } },
    select: { id: true },
  });
  const todos = [...userIds, ...criados.map((u) => u.id)];
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: todos } },
  });
  await prisma.user.deleteMany({ where: { id: { in: todos } } });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
}, 120_000);

const http = () => request(app.getHttpServer());

async function status(
  r: Rota,
  credencial: { cookie?: string; authorization?: string },
) {
  let t = http()[r.metodo](r.url);
  if (credencial.cookie) t = t.set("Cookie", credencial.cookie);
  if (credencial.authorization)
    t = t.set("Authorization", credencial.authorization);
  return (await t.send({})).status;
}

// ── 1. Varredura das rotas Nest ─────────────────────────────────────────────

describe("varredura de todas as rotas Nest de painel (017.7)", () => {
  const FECHADAS = ROTAS.filter((r) => !r.liberada);
  const LIBERADAS = ROTAS.filter((r) => r.liberada);

  it("a varredura achou as rotas (não passa em branco)", () => {
    expect(ROTAS.length).toBeGreaterThanOrEqual(400);
    expect(LIBERADAS.length).toBeGreaterThanOrEqual(30);
    expect(FECHADAS.length).toBeGreaterThan(LIBERADAS.length);
  });

  it("0 rota fora da lista alcançável: SaaS A e SaaS B recebem 403 em todas", async () => {
    const vazaram: string[] = [];
    for (const r of FECHADAS) {
      for (const [nome, c] of [
        ["A", cookieA],
        ["B", cookieB],
      ] as const) {
        const s = await status(r, { cookie: c });
        if (s !== 403)
          vazaram.push(
            `${nome} ${r.metodo.toUpperCase()} ${r.url} → ${s} (${r.origem})`,
          );
      }
    }
    expect(vazaram).toEqual([]);
  }, 300_000);

  it("chave de API de tenant SaaS e conta sem vínculo: 403 em TODAS, inclusive nas liberadas", async () => {
    const vazaram: string[] = [];
    for (const r of ROTAS) {
      const s1 = await status(r, { authorization: chaveSaas });
      // 429 = o limitador de taxa da chave respondeu antes: também é bloqueio.
      if (s1 !== 403 && s1 !== 429)
        vazaram.push(`chave ${r.metodo.toUpperCase()} ${r.url} → ${s1}`);
      const s2 = await status(r, { cookie: cookieSolto });
      if (s2 !== 403)
        vazaram.push(`sem vínculo ${r.metodo.toUpperCase()} ${r.url} → ${s2}`);
    }
    expect(vazaram).toEqual([]);
  }, 400_000);

  it("rota liberada: a sessão SaaS nunca recebe 401 e a decisão é do próprio handler", async () => {
    const sem401: string[] = [];
    for (const r of LIBERADAS) {
      const s = await status(r, { cookie: cookieA });
      if (s === 401) sem401.push(`${r.metodo.toUpperCase()} ${r.url}`);
    }
    expect(sem401).toEqual([]);
  }, 200_000);

  it("a agência continua autenticada nas rotas liberadas (nunca 401)", async () => {
    const r401: string[] = [];
    for (const r of LIBERADAS) {
      if ((await status(r, { cookie: cookieAgencia })) === 401)
        r401.push(`${r.metodo.toUpperCase()} ${r.url}`);
    }
    expect(r401).toEqual([]);
  }, 200_000);
});

// ── 1b. Atores da agência e contas sem tenant (fechamento do ciclo) ─────────

describe("matriz completa de atores (fechamento do Ciclo 6)", () => {
  const LEITURAS = ROTAS.filter((r) => r.metodo === "get");

  async function resposta(r: Rota, cookieDoAtor: string) {
    const res = await http()[r.metodo](r.url).set("Cookie", cookieDoAtor);
    return {
      status: res.status,
      erro: String((res.body as { error?: unknown } | undefined)?.error ?? ""),
    };
  }

  it("conta de cadastro/Hub ainda sem tenant (rascunho): 403 em TODAS as rotas, inclusive as liberadas", async () => {
    const vazaram: string[] = [];
    for (const r of ROTAS) {
      const s = await status(r, { cookie: cookieRascunho });
      if (s !== 403) vazaram.push(`${r.metodo.toUpperCase()} ${r.url} → ${s}`);
    }
    expect(vazaram).toEqual([]);
  }, 400_000);

  it("agência (colaborador, admin e Master) continua entrando em todas as leituras: nunca 401 e nunca o bloqueio de tenant", async () => {
    expect(LEITURAS.length).toBeGreaterThan(100);
    const problemas: string[] = [];
    for (const [nome, c] of [
      ["colaborador", cookieAgencia],
      ["admin", cookieAdminAgencia],
      ["master", cookieMaster],
    ] as const) {
      for (const r of LEITURAS) {
        const { status: st, erro } = await resposta(r, c);
        if (st === 401) problemas.push(`${nome} ${r.url} → 401`);
        if (erro === AGENCY_BLOCKED_MESSAGE)
          problemas.push(`${nome} ${r.url} → bloqueio de tenant`);
      }
    }
    expect(problemas).toEqual([]);
  }, 600_000);

  it("chave de API de agente da agência: nunca recebe o bloqueio de tenant em nenhuma leitura (429 do limitador não conta)", async () => {
    const problemas: string[] = [];
    for (const r of LEITURAS) {
      const res = await http().get(r.url).set("Authorization", chaveAgencia);
      const erro = String(
        (res.body as { error?: unknown } | undefined)?.error ?? "",
      );
      if (erro === AGENCY_BLOCKED_MESSAGE)
        problemas.push(`${r.url} → bloqueio de tenant (${res.status})`);
    }
    expect(problemas).toEqual([]);
  }, 300_000);

  it("rotas liberadas: a agência (admin e Master) nunca recebe 401 nem o bloqueio de tenant", async () => {
    const problemas: string[] = [];
    for (const [nome, c] of [
      ["admin", cookieAdminAgencia],
      ["master", cookieMaster],
    ] as const) {
      for (const r of ROTAS.filter((x) => x.liberada)) {
        const { status: st, erro } = await resposta(r, c);
        if (st === 401 || erro === AGENCY_BLOCKED_MESSAGE)
          problemas.push(`${nome} ${r.metodo.toUpperCase()} ${r.url} → ${st}`);
      }
    }
    expect(problemas).toEqual([]);
  }, 300_000);

  it("rota de Master (concessão de pacote e oferta): sessão SaaS recebe 403, colaborador e admin comum da agência não passam", async () => {
    const mestres = ROTAS.filter((r) => r.url.includes("/api/painel/saas/"));
    expect(mestres.length).toBeGreaterThan(0);
    for (const r of mestres) {
      for (const c of [cookieA, cookieB, cookieAgencia]) {
        expect(await status(r, { cookie: c })).toBe(403);
      }
    }
  }, 120_000);
});

// ── 2. Rotas Next de painel ─────────────────────────────────────────────────

describe("rotas Next de painel (017.7)", () => {
  function rotasNext(dir: string, saida: string[] = []): string[] {
    for (const nome of readdirSync(dir)) {
      const p = join(dir, nome);
      if (statSync(p).isDirectory()) rotasNext(p, saida);
      else if (nome === "route.ts") saida.push(p);
    }
    return saida;
  }
  const GUARD = /\b(require[A-Za-z]*|withTenantScope|guard[A-Za-z]*)\s*\(/;

  it("toda rota de painel chama um guard reconhecido (nenhuma esquecida)", () => {
    const todas = rotasNext(
      join(RAIZ, "Front_End", "src", "app", "api", "painel"),
    );
    expect(todas.length).toBeGreaterThanOrEqual(90);
    const semGuard = todas
      .filter((f) => !GUARD.test(readFileSync(f, "utf8")))
      .map((f) => f.replace(RAIZ, "").replace(/\\/g, "/"));
    expect(semGuard).toEqual([]);
  });
});

// ── 3. Percurso A × B ───────────────────────────────────────────────────────

describe("percurso A × B pelos domínios liberados (017.7)", () => {
  it("o que A cria nos 5 domínios não aparece para B, nem na agência, e o consumo de B fica zerado", async () => {
    const mb = Buffer.alloc(1024, 7);
    await http()
      .post("/api/painel/crm/contatos")
      .set("Cookie", cookieA)
      .send({ name: `${RUN} contato A` })
      .expect(201);
    await http()
      .post("/api/painel/crm/negocios")
      .set("Cookie", cookieA)
      .send({ title: `${RUN} negócio A` })
      .expect(201);
    await http()
      .post("/api/painel/tarefas/itens")
      .set("Cookie", cookieA)
      .send({ title: `${RUN} tarefa A` })
      .expect(201);
    await http()
      .post("/api/painel/arquivos/itens")
      .set("Cookie", cookieA)
      .attach("file", mb, {
        filename: "a.bin",
        contentType: "application/octet-stream",
      })
      .expect(201);
    await http()
      .post("/api/painel/equipe/membros")
      .set("Cookie", cookieA)
      .send({
        name: `${RUN} membro`,
        email: `${randomUUID()}@novo-${RUN}.test`,
        password: "senha-forte-123",
      })
      .expect(201);

    for (const [outro, nome] of [
      [cookieB, "B"],
      [cookieAgencia, "agência"],
    ] as const) {
      const contatos = (
        await http()
          .get(`/api/painel/crm/contatos?q=${RUN}`)
          .set("Cookie", outro)
          .expect(200)
      ).body.contacts;
      expect(JSON.stringify(contatos), nome).not.toContain("contato A");
      if (outro === cookieB) {
        const negocios = (
          await http()
            .get("/api/painel/crm/negocios")
            .set("Cookie", outro)
            .expect(200)
        ).body;
        expect(JSON.stringify(negocios)).not.toContain("negócio A");
        const tarefas = (
          await http()
            .get("/api/painel/tarefas/itens")
            .set("Cookie", outro)
            .expect(200)
        ).body;
        expect(JSON.stringify(tarefas)).not.toContain("tarefa A");
        const arquivos = (
          await http()
            .get("/api/painel/arquivos/itens")
            .set("Cookie", outro)
            .expect(200)
        ).body;
        expect(arquivos.files).toEqual([]);
        const equipe = (
          await http()
            .get("/api/painel/equipe")
            .set("Cookie", outro)
            .expect(200)
        ).body;
        expect(JSON.stringify(equipe)).not.toContain(`${RUN} membro`);
      }
    }
    // Os dados de A moram só no tenant de A.
    expect(await prisma.deal.count({ where: { tenantId: TB } })).toBe(0);
    expect(await prisma.task.count({ where: { tenantId: TB } })).toBe(0);
    expect(await prisma.spaceFile.count({ where: { tenantId: TB } })).toBe(0);
    expect(await prisma.crmContact.count({ where: { tenantId: TB } })).toBe(0);
    expect(
      await prisma.deal.count({
        where: { tenantId: AGENCIA, title: { contains: "negócio A" } },
      }),
    ).toBe(0);
  });
});

// ── 4. Sombra sem falso positivo ────────────────────────────────────────────

describe("sombra sem falso positivo, com os números reais do plano Free (017.7)", () => {
  beforeEach(() => {
    const snapshot = internalFlowOfferSnapshot();
    vi.mocked(loadEffectiveRights).mockImplementation(
      async (_db, scope, productKey, opts) =>
        resolveEffectiveRights({
          organizationId: scope.organizationId,
          productKey,
          offer: {
            id: "free-real",
            productKey,
            limitsApproved: true,
            packages: snapshot.packages,
            promotion: null,
          },
          promotion: null,
          paidPackage: null,
          addons: [],
          usage: opts.usage ?? {},
          now: opts.now,
        }),
    );
  });

  const sombras = (tenantId: string) =>
    prisma.commercialFlowEvent.count({
      where: { tenantId, type: "saas.entitlement_shadow" },
    });

  it("uso normal dentro do Free não gera nenhum registro de sombra", async () => {
    delete process.env.SAAS_ENTITLEMENTS_MODE; // padrão: shadow
    const t = await tenantSaas("sombra");
    const c = await cookie(await pessoa("sombra", t));
    for (let i = 0; i < 5; i++) {
      await http()
        .post("/api/painel/crm/negocios")
        .set("Cookie", c)
        .send({ title: `${RUN} n${i}` })
        .expect(201);
    }
    await http()
      .post("/api/painel/crm/contatos")
      .set("Cookie", c)
      .send({ name: `${RUN} c` })
      .expect(201);
    await http()
      .post("/api/painel/tarefas/itens")
      .set("Cookie", c)
      .send({ title: `${RUN} t` })
      .expect(201);
    await http()
      .post("/api/painel/arquivos/itens")
      .set("Cookie", c)
      .attach("file", Buffer.alloc(2048, 1), {
        filename: "x.bin",
        contentType: "application/octet-stream",
      })
      .expect(201);
    await http()
      .post("/api/painel/crm/pipelines")
      .set("Cookie", c)
      .send({ name: `${RUN} funil` })
      .expect(201);
    expect(await sombras(t)).toBe(0);
  });

  it("passar do teto do Free (10 negócios abertos) é observado, sem bloquear, em shadow", async () => {
    delete process.env.SAAS_ENTITLEMENTS_MODE;
    const t = await tenantSaas("sombra2");
    const c = await cookie(await pessoa("sombra2", t));
    for (let i = 0; i < 12; i++) {
      await http()
        .post("/api/painel/crm/negocios")
        .set("Cookie", c)
        .send({ title: `${RUN} m${i}` })
        .expect(201);
    }
    expect(await prisma.deal.count({ where: { tenantId: t } })).toBe(12);
    expect(await sombras(t)).toBe(2); // o 11º e o 12º
  });

  it("enforce em homologação: o 11º negócio aberto do Free é 409 PLAN_LIMIT", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    const t = await tenantSaas("enforce");
    const c = await cookie(await pessoa("enforce", t));
    for (let i = 0; i < 10; i++) {
      await http()
        .post("/api/painel/crm/negocios")
        .set("Cookie", c)
        .send({ title: `${RUN} e${i}` })
        .expect(201);
    }
    const r = await http()
      .post("/api/painel/crm/negocios")
      .set("Cookie", c)
      .send({ title: `${RUN} e10` });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("PLAN_LIMIT");
    // Leitura continua; o segundo membro no Free (titular = 1/1) também é recusado.
    await http().get("/api/painel/crm/negocios").set("Cookie", c).expect(200);
    const membro = await http()
      .post("/api/painel/equipe/membros")
      .set("Cookie", c)
      .send({
        name: `${RUN} m`,
        email: `${randomUUID()}@novo-${RUN}.test`,
        password: "senha-forte-123",
      });
    expect(membro.status).toBe(409);
    expect(membro.body.code).toBe("PLAN_LIMIT");
  });
});

// ── 5. Matriz cron × tenant ─────────────────────────────────────────────────

describe("matriz cron × tenant (017.7)", () => {
  it("o único job que varre todos os tenants inclui o SaaS, e não escreve nada nele nem na agência", async () => {
    const t = await tenantSaas("cron");
    expect(await listActiveTenantIds()).toContain(t);
    const tarefasAntes = await prisma.task.count({
      where: { tenantId: { in: [t, AGENCIA] } },
    });
    const eventosAntes = await prisma.commercialFlowEvent.count({
      where: { tenantId: t },
    });
    const resultado = await reconcileMissingKickoffTasks({
      tenantId: t,
      space: "marketing",
      limit: 50,
    });
    expect(resultado).toMatchObject({ scanned: 0, repaired: 0, failed: 0 });
    expect(
      await prisma.task.count({ where: { tenantId: { in: [t, AGENCIA] } } }),
    ).toBe(tarefasAntes);
    expect(
      await prisma.commercialFlowEvent.count({ where: { tenantId: t } }),
    ).toBe(eventosAntes);
  });

  it("os demais jobs usam o tenant fixo da agência: o código não enumera tenants fora do reconciliador de Kickoff", () => {
    const usos: string[] = [];
    const varrer = (dir: string) => {
      for (const nome of readdirSync(dir)) {
        const p = join(dir, nome);
        if (statSync(p).isDirectory()) varrer(p);
        else if (
          /\.ts$/.test(nome) &&
          !/\.test\.ts$/.test(nome) &&
          /\blistActiveTenantIds\s*\(|prisma\.tenant\.findMany\s*\(/.test(
            readFileSync(p, "utf8"),
          )
        ) {
          usos.push(p.replace(RAIZ, "").replace(/\\/g, "/").replace(/^\//, ""));
        }
      }
    };
    varrer(join(RAIZ, "Back_end", "src"));
    // Quem define o enumerador e o único chamador (o cron de reconciliação).
    expect(usos.sort()).toEqual([
      "Back_end/src/cron/cron.controller.ts",
      "Back_end/src/lib/comercial/reconciliacao.ts",
    ]);
  });
});

describe("a agência fica intacta (critério 7 do Ciclo 6)", () => {
  it("contagens de Deal, Task, Invoice, Payment, Client, Contract, contatos, arquivos, tenants e usuários iguais antes e depois de tudo", async () => {
    expect(await contagensAgencia()).toEqual(baseAgencia);
  });
});
