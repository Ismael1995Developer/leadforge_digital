/**
 * Contrato Nest da conta do Telegram (Feature-010.1): guard (401/403), tenant
 * repassado ao gateway, status do gateway preservado, senha validada sem eco
 * e com limite de tentativas. O gateway é um servidor HTTP falso local.
 */
import "reflect-metadata";
import http from "node:http";
import { randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
requireTestDatabaseUrl();

const GATEWAY = vi.hoisted(() => {
  const port = 41000 + Math.floor(Math.random() * 2000);
  process.env.WPP_GATEWAY_URL = `http://127.0.0.1:${port}`;
  process.env.WPP_GATEWAY_TOKEN = "token-contrato-telegram";
  return { port, token: "token-contrato-telegram" };
});

vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado dentro do backend NestJS");
  }),
}));
import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { AppModule } from "../app.module";

const SEGREDO = "segredo-contrato-telegram-somente-local";
const BASE = "/api/painel/canais/telegram";
const criados: string[] = [];
const recebidos: {
  method: string;
  url: string;
  token?: string;
  body: string;
}[] = [];
let app: INestApplication;
let gateway: http.Server;
const segredoOriginal = process.env.AUTH_SECRET;

/** Respostas do gateway falso, por rota. */
function responder(
  req: http.IncomingMessage,
  body: string,
  res: http.ServerResponse,
) {
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  };
  const url = req.url ?? "";
  if (url.startsWith("/telegram/sessions?")) {
    return json(200, {
      enabled: true,
      sessions: [{ id: "marketing", status: "disconnected", updatedAt: 1 }],
    });
  }
  if (url === "/telegram/sessions/solar/start") {
    return json(503, {
      error: "Integração com o Telegram desligada no gateway.",
      errorCode: "TELEGRAM_DISABLED",
    });
  }
  if (url === "/telegram/sessions/myfamily/start") {
    return json(404, { error: "unknown session" });
  }
  if (url === "/telegram/sessions/particular/start") {
    // Gateway caindo no meio do pedido: o fetch do app falha (502).
    req.socket.destroy();
    return;
  }
  if (url.endsWith("/start")) {
    return json(200, {
      state: {
        id: "marketing",
        status: "qr_ready",
        qr: "tg://login?token=abc",
        updatedAt: 2,
      },
    });
  }
  if (url.endsWith("/password")) {
    const { password } = JSON.parse(body) as { password: string };
    return json(200, {
      state: {
        id: "marketing",
        status: password === "certa" ? "connected" : "password_needed",
        updatedAt: 3,
      },
    });
  }
  if (url.endsWith("/logout")) {
    return json(200, { ok: true, hadSession: true, revoked: true });
  }
  return json(404, { error: "unknown session" });
}

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  gateway = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      recebidos.push({
        method: req.method ?? "",
        url: req.url ?? "",
        token: req.headers["x-gateway-token"] as string | undefined,
        body,
      });
      responder(req, body, res);
    });
  });
  await new Promise<void>((r) => gateway.listen(GATEWAY.port, "127.0.0.1", r));
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
});

afterAll(async () => {
  await app?.close();
  await new Promise<void>((r) => gateway.close(() => r()));
  process.env.AUTH_SECRET = segredoOriginal;
});

afterEach(async () => {
  recebidos.splice(0);
  const ids = criados.splice(0);
  await prisma.userActivityEvent.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

/** Dono da conta do tenant: o único (com o Master) que passa no gate. */
const dono = () => pessoa("admin", { owner: true });

async function pessoa(
  role: "admin" | "colaborador",
  opts: { owner?: boolean } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-telegram.test`,
      password: "x",
      name: `Pessoa Telegram ${role}`,
      role,
      kind: "HUMAN",
      spaces: ["marketing", "solar", "myfamily", "particular"],
      whatsappSpaces: ["marketing"],
    },
  });
  criados.push(user.id);
  if (opts.owner) {
    await prisma.tenantMembership.create({
      data: { tenantId: getDefaultTenantId(), userId: user.id, role: "owner" },
    });
  }
  const valor = await encode({
    token: { id: user.id },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return {
    id: user.id,
    cookie: `authjs.session-token=${valor}; lf_space=marketing`,
  };
}

const http2 = () => request(app.getHttpServer());

describe("Nest canais/telegram — guard", () => {
  it.each([
    ["get", BASE],
    ["get", `${BASE}/marketing/status`],
    ["post", `${BASE}/marketing/connect`],
    ["post", `${BASE}/marketing/password`],
    ["post", `${BASE}/marketing/logout`],
    ["get", `${BASE}/marketing/stream`],
  ] as const)("%s %s sem cookie → 401", async (method, path) => {
    expect((await http2()[method](path)).status).toBe(401);
  });

  it("colaborador, mesmo com o WhatsApp liberado no espaço, recebe 403 e o gateway não é chamado", async () => {
    const { cookie } = await pessoa("colaborador");
    for (const [method, path] of [
      ["get", BASE],
      ["post", `${BASE}/marketing/connect`],
      ["post", `${BASE}/marketing/password`],
      ["post", `${BASE}/marketing/logout`],
      ["get", `${BASE}/marketing/stream`],
    ] as const) {
      expect((await http2()[method](path).set("Cookie", cookie)).status).toBe(
        403,
      );
    }
    expect(recebidos).toHaveLength(0);
  });

  it("admin operacional, sem ser dono da conta, também recebe 403", async () => {
    const { cookie } = await pessoa("admin");
    for (const [method, path] of [
      ["get", BASE],
      ["post", `${BASE}/marketing/connect`],
      ["post", `${BASE}/marketing/logout`],
    ] as const) {
      expect((await http2()[method](path).set("Cookie", cookie)).status).toBe(
        403,
      );
    }
    expect(recebidos).toHaveLength(0);
  });

  it("espaço inexistente: 404 sem chamar o gateway", async () => {
    const { cookie } = await dono();
    const res = await http2()
      .post(`${BASE}/inexistente/connect`)
      .set("Cookie", cookie);
    expect(res.status).toBe(404);
    expect(recebidos).toHaveLength(0);
  });
});

describe("Nest canais/telegram — admin", () => {
  it("lista e conecta com o tenant da sessão e o token do gateway; grava a trilha", async () => {
    const { id, cookie } = await dono();
    const tenantId = getDefaultTenantId();

    const lista = await http2().get(BASE).set("Cookie", cookie).expect(200);
    expect(lista.body.enabled).toBe(true);

    const res = await http2()
      .post(`${BASE}/marketing/connect`)
      .set("Cookie", cookie)
      .expect(200);
    expect(res.body.state.status).toBe("qr_ready");

    expect(recebidos.map((r) => r.url)).toEqual([
      `/telegram/sessions?tenant=${encodeURIComponent(tenantId)}`,
      "/telegram/sessions/marketing/start",
    ]);
    expect(recebidos.every((r) => r.token === GATEWAY.token)).toBe(true);
    expect(JSON.parse(recebidos[1]!.body)).toEqual({ tenantId });

    const trilha = await prisma.userActivityEvent.findMany({
      where: { userId: id },
    });
    expect(trilha.map((t) => t.type)).toEqual(["CHANNEL_CONNECT_STARTED"]);
  });

  it("preserva 503 TELEGRAM_DISABLED e esconde o 404 do gateway", async () => {
    const { cookie } = await dono();
    const off = await http2()
      .post(`${BASE}/solar/connect`)
      .set("Cookie", cookie);
    expect(off.status).toBe(503);
    expect(off.body.errorCode).toBe("TELEGRAM_DISABLED");

    const outro = await http2()
      .post(`${BASE}/myfamily/connect`)
      .set("Cookie", cookie);
    expect(outro.status).toBe(404);
    expect(outro.body.error).toBe("Conta do Telegram não encontrada.");

    const caiu = await http2()
      .post(`${BASE}/particular/connect`)
      .set("Cookie", cookie);
    expect(caiu.status).toBe(502);
    expect(caiu.body.error).not.toMatch(/whatsapp/i);
  });

  it("senha: valida sem devolver o valor e repassa ao gateway uma vez", async () => {
    const { cookie } = await dono();
    const vazia = await http2()
      .post(`${BASE}/marketing/password`)
      .set("Cookie", cookie)
      .send({ password: "x".repeat(300) });
    expect(vazia.status).toBe(400);
    expect(JSON.stringify(vazia.body)).not.toContain("xxxxxxxx");
    expect(recebidos).toHaveLength(0);

    const ok = await http2()
      .post(`${BASE}/marketing/password`)
      .set("Cookie", cookie)
      .send({ password: "certa" })
      .expect(200);
    expect(ok.body.state.status).toBe("connected");
    expect(recebidos).toHaveLength(1);
  });

  it("senha: limite de 5 tentativas por conta em 15 min (429)", async () => {
    const { cookie } = await dono();
    const tentar = () =>
      http2()
        .post(`${BASE}/particular/password`)
        .set("Cookie", cookie)
        .send({ password: "errada" });
    for (let i = 0; i < 5; i++) expect((await tentar()).status).toBe(200);
    expect((await tentar()).status).toBe(429);
  });

  it("desconectar devolve se o Telegram revogou e grava a trilha", async () => {
    const { id, cookie } = await dono();
    const res = await http2()
      .post(`${BASE}/marketing/logout`)
      .set("Cookie", cookie)
      .expect(200);
    expect(res.body).toEqual({ ok: true, hadSession: true, revoked: true });
    const trilha = await prisma.userActivityEvent.findMany({
      where: { userId: id },
    });
    expect(trilha.map((t) => t.type)).toEqual(["CHANNEL_DISCONNECTED"]);
  });
});
