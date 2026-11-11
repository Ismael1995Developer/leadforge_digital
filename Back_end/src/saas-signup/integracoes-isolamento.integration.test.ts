/**
 * Feature-017.5 — nenhuma operação de WhatsApp, canais ou automação alcança o
 * cliente SaaS, e o callback do n8n só aceita automação da agência.
 *
 * 1. Varredura das rotas de painel de WhatsApp e canais (descobertas lendo os
 *    controllers) com sessão SaaS e com chave de API de tenant SaaS → 403.
 * 2. As rotas Next de automações do painel, com sessão SaaS → 403.
 * 3. Callback do n8n: automação de tenant SaaS e inexistente → 400 sem gravar;
 *    a da agência continua gravando.
 * 4. As automações da agência só disparam para a agência (callers × tenant).
 *
 *   npx vitest run Back_end/src/saas-signup/integracoes-isolamento.integration.test.ts
 */
import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/n8n/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@backend/lib/n8n/client")>()),
  triggerWebhook: vi.fn().mockResolvedValue({ ok: true, status: 200 }),
}));

import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { generateApiKey, hashApiKey } from "@backend/lib/auth/api-key-format";
import { triggerWebhook } from "@backend/lib/n8n/client";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import { AppModule } from "../app.module";
import { POST as callback } from "../../../Front_End/src/app/api/automacoes/callback/route";
import {
  GET as listarAutomacoes,
  POST as criarAutomacao,
} from "../../../Front_End/src/app/api/painel/automacoes/route";
import {
  DELETE as apagarAutomacao,
  GET as lerAutomacao,
  PATCH as editarAutomacao,
} from "../../../Front_End/src/app/api/painel/automacoes/[id]/route";
import { POST as executar } from "../../../Front_End/src/app/api/painel/automacoes/[id]/executar/route";
import { GET as historico } from "../../../Front_End/src/app/api/painel/automacoes/[id]/runs/route";
import { POST as testar } from "../../../Front_End/src/app/api/painel/automacoes/[id]/test/route";
import { GET as n8n } from "../../../Front_End/src/app/api/painel/automacoes/n8n/route";

const SEGREDO = "segredo-isolamento-saas-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
const callbackOriginal = process.env.AUTOMATION_CALLBACK_SECRET;
const RUN = `is${Date.now()}`;
const TIPO = `${RUN}-tipo`;

let app: INestApplication;
const userIds: string[] = [];
const tenantIds: string[] = [];
const automationIds: string[] = [];
let tenantSaas = "";
let saasUser = "";
let saasCookie = "";
let saasKey = "";

async function tenantComOrganizacao() {
  const id = `${RUN}-saas-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  tenantIds.push(id);
  await prisma.saasOrganization.create({
    data: { name: `org ${id}`, tenantId: id },
  });
  return id;
}

async function usuario(tenantId: string, kind: "HUMAN" | "AI") {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}.test`,
      password: "x",
      name: `${RUN} ${kind}`,
      role: "colaborador",
      kind,
      spaces: ["marketing"],
    },
  });
  userIds.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId, userId: user.id, role: "member", active: true },
  });
  return user.id;
}

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  process.env.AUTOMATION_CALLBACK_SECRET = "callback-teste-local";
  tenantSaas = await tenantComOrganizacao();
  saasUser = await usuario(tenantSaas, "HUMAN");
  saasCookie = `authjs.session-token=${await encode({
    token: { id: saasUser },
    secret: SEGREDO,
    salt: "authjs.session-token",
  })}; lf_space=marketing`;
  const agente = await usuario(tenantSaas, "AI");
  const { key, prefix } = generateApiKey();
  await prisma.userApiKey.create({
    data: {
      tenantId: tenantSaas,
      userId: agente,
      name: "sonda",
      prefix,
      keyHash: hashApiKey(key),
    },
  });
  saasKey = `Bearer ${key}`;

  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
}, 120_000);

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
  if (callbackOriginal === undefined)
    delete process.env.AUTOMATION_CALLBACK_SECRET;
  else process.env.AUTOMATION_CALLBACK_SECRET = callbackOriginal;
  await prisma.automationRun.deleteMany({
    where: { automationId: { in: automationIds } },
  });
  await prisma.automation.deleteMany({ where: { id: { in: automationIds } } });
  await prisma.userApiKey.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

// ── 1. Varredura das rotas Nest ─────────────────────────────────────────────

const METODO =
  /@(Get|Post|Put|Patch|Delete)\(\s*(?:["'`]([^"'`]*)["'`])?\s*\)/g;

function controllers(dir: string): string[] {
  const out: string[] = [];
  const raiz = join(process.cwd(), "Back_end", "src", dir);
  for (const nome of readdirSync(raiz)) {
    if (nome.endsWith(".controller.ts")) out.push(join(raiz, nome));
  }
  return out;
}

function rotasDe(arquivo: string): { metodo: string; url: string }[] {
  const fonte = readFileSync(arquivo, "utf8");
  const base =
    /@Controller\(\s*["'`]([^"'`]*)["'`]\s*\)/.exec(fonte)?.[1] ?? "";
  const rotas: { metodo: string; url: string }[] = [];
  for (const m of fonte.matchAll(METODO)) {
    const sufixo = m[2] ? `/${m[2]}` : "";
    const url = `/${base}${sufixo}`
      .replace(/\/+/g, "/")
      .replace(/:[A-Za-z]+/g, "x");
    rotas.push({ metodo: m[1]!.toLowerCase(), url });
  }
  return rotas;
}

const ALVOS = [...controllers("whatsapp"), ...controllers("canais")];
const ROTAS = ALVOS.flatMap(rotasDe);

describe("WhatsApp e canais × tenant SaaS (017.5)", () => {
  it("a varredura achou as rotas (não passa em branco)", () => {
    expect(ALVOS.length).toBeGreaterThanOrEqual(3);
    expect(ROTAS.length).toBeGreaterThanOrEqual(10);
  });

  it.each(ROTAS.map((r) => [`${r.metodo.toUpperCase()} ${r.url}`, r] as const))(
    "%s → 403 com sessão SaaS e com chave de API SaaS",
    async (_nome, r) => {
      const req = (a: (u: string) => request.Test) => a(r.url);
      const http = () => request(app.getHttpServer());
      const verbo = (r.metodo === "delete" ? "delete" : r.metodo) as
        | "get"
        | "post"
        | "put"
        | "patch"
        | "delete";
      const sessao = await req((u) =>
        http()[verbo](u).set("Cookie", saasCookie).send({}),
      );
      expect(sessao.status).toBe(403);
      const chave = await req((u) =>
        http()[verbo](u).set("Authorization", saasKey).send({}),
      );
      expect(chave.status).toBe(403);
    },
  );
});

// ── 2. Rotas Next de automações do painel ───────────────────────────────────

describe("automações do painel × tenant SaaS (017.5)", () => {
  const ctx = { params: Promise.resolve({ id: "x" }) };
  const req = (metodo: string) =>
    new NextRequest("http://localhost/api/painel/automacoes", {
      method: metodo,
      ...(metodo === "GET" || metodo === "DELETE" ? {} : { body: "{}" }),
    });

  it.each([
    ["GET /automacoes", () => listarAutomacoes(req("GET"))],
    ["POST /automacoes", () => criarAutomacao(req("POST"))],
    ["GET /automacoes/:id", () => lerAutomacao(req("GET"), ctx)],
    ["PATCH /automacoes/:id", () => editarAutomacao(req("PATCH"), ctx)],
    ["DELETE /automacoes/:id", () => apagarAutomacao(req("DELETE"), ctx)],
    ["POST /automacoes/:id/executar", () => executar(req("POST"), ctx)],
    ["POST /automacoes/:id/test", () => testar(req("POST"), ctx)],
    ["GET /automacoes/:id/runs", () => historico(req("GET"), ctx)],
    ["GET /automacoes/n8n", () => n8n()],
  ])("%s → 403 com sessão SaaS", async (_nome, chamar) => {
    vi.mocked(auth).mockResolvedValue({
      user: { id: saasUser, role: "colaborador" },
    } as never);
    try {
      expect((await chamar()).status).toBe(403);
    } finally {
      vi.mocked(auth).mockReset();
    }
  });
});

// ── 3. Callback do n8n ──────────────────────────────────────────────────────

async function automacao(tenantId: string) {
  const a = await prisma.automation.create({
    data: {
      tenantId,
      space: "marketing",
      name: `${RUN} automação`,
      type: TIPO,
      webhookUrl: "https://n8n.exemplo.test/webhook/x",
    },
  });
  automationIds.push(a.id);
  return a.id;
}

const chamarCallback = (
  automationId: string,
  segredo = "callback-teste-local",
) =>
  callback(
    new NextRequest("http://localhost/api/automacoes/callback", {
      method: "POST",
      headers: {
        "x-automation-secret": segredo,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        automationId,
        status: "success",
        payload: { ok: true },
      }),
    }),
  );

describe("callback do n8n × tenant (017.5)", () => {
  it("automação de tenant SaaS e inexistente: 400 igual, e nada é gravado", async () => {
    const deSaas = await automacao(tenantSaas);
    const r1 = await chamarCallback(deSaas);
    const r2 = await chamarCallback("id-que-nao-existe");
    expect(r1.status).toBe(400);
    expect(r2.status).toBe(400);
    // Mesma resposta: o callback não diz se o id existe.
    expect(await r1.json()).toEqual(await r2.json());
    expect(
      await prisma.automationRun.count({ where: { automationId: deSaas } }),
    ).toBe(0);
  });

  it("automação da agência continua gravando a execução", async () => {
    const daAgencia = await automacao("leadforge");
    const res = await chamarCallback(daAgencia);
    expect(res.status).toBe(201);
    expect(
      await prisma.automationRun.count({ where: { automationId: daAgencia } }),
    ).toBe(1);
  });

  it("segredo ausente ou errado segue 503/401, como antes", async () => {
    const id = await automacao("leadforge");
    expect((await chamarCallback(id, "errado")).status).toBe(401);
    const guardado = process.env.AUTOMATION_CALLBACK_SECRET;
    delete process.env.AUTOMATION_CALLBACK_SECRET;
    try {
      expect((await chamarCallback(id)).status).toBe(503);
    } finally {
      process.env.AUTOMATION_CALLBACK_SECRET = guardado;
    }
  });
});

// ── 4. Automações da agência × tenant ───────────────────────────────────────

describe("triggerAutomationsByType × tenant (017.5)", () => {
  it("só dispara automação da agência: a de tenant SaaS nunca sai, nem fora de requisição", async () => {
    const deSaas = await automacao(tenantSaas);
    const daAgencia = await automacao("leadforge");
    vi.mocked(triggerWebhook).mockClear();

    const disparadas = await triggerAutomationsByType("marketing", TIPO, {
      x: 1,
    });
    expect(disparadas).toBeGreaterThanOrEqual(1);
    const chamadas = vi
      .mocked(triggerWebhook)
      .mock.calls.map((c) => (c[1] as { automationId: string }).automationId);
    expect(chamadas).toContain(daAgencia);
    expect(chamadas).not.toContain(deSaas);
  });
});
