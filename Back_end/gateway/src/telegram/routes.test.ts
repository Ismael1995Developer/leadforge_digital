import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { TelegramManager } from "./manager";
import { registerTelegramRoutes } from "./routes";
import { fakeFactory, testConfig, until } from "./test-helpers";

const TENANT = "leadforge";
const OTHER = "outro";
const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

function build(opts: { enabled?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tg-routes-"));
  const fake = fakeFactory();
  const manager = new TelegramManager(
    testConfig({ enabled: opts.enabled ?? true }),
    opts.enabled === false ? null : fake.factory,
    dir,
    { settleMs: 300, qrLoginMs: 5000 },
  );
  const app = Fastify({ logger: false });
  registerTelegramRoutes(app, manager);
  cleanups.push(() => {
    manager.shutdown();
    void app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { app, fake, manager };
}

/** Abre o login e devolve quando o QR estiver no ar. */
async function startLogin(ctx: ReturnType<typeof build>, id = "marketing") {
  const pending = ctx.app.inject({
    method: "POST",
    url: `/telegram/sessions/${id}/start`,
    payload: { tenantId: TENANT },
  });
  await until(() => Boolean(ctx.fake.last()?.handlers));
  ctx.fake.last().emitQr();
  return pending;
}

describe("rotas do Telegram", () => {
  it("desligado: 503 TELEGRAM_DISABLED e lista vazia", async () => {
    const { app } = build({ enabled: false });
    const res = await app.inject({
      method: "POST",
      url: "/telegram/sessions/marketing/start",
      payload: { tenantId: TENANT },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().errorCode).toBe("TELEGRAM_DISABLED");
    const list = await app.inject({ url: `/telegram/sessions?tenant=${TENANT}` });
    expect(list.json()).toEqual({ enabled: false, sessions: [] });
  });

  it("espaço fora de TG_ALLOWED_SESSIONS: 404", async () => {
    const { app } = build();
    const res = await app.inject({
      url: `/telegram/sessions/particular/status?tenant=${TENANT}`,
    });
    expect(res.statusCode).toBe(404);
  });

  it("sem tenant ou tenant malformado: 400", async () => {
    const { app } = build();
    expect(
      (await app.inject({ url: "/telegram/sessions/marketing/status" })).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/telegram/sessions/marketing/start",
          payload: { tenantId: "../x" },
        })
      ).statusCode,
    ).toBe(400);
  });

  it("start devolve o QR; outro tenant não vê nem aciona a conta", async () => {
    const ctx = build();
    const res = await startLogin(ctx);
    expect(res.statusCode).toBe(200);
    expect(res.json().state.status).toBe("qr_ready");

    const status = await ctx.app.inject({
      url: `/telegram/sessions/marketing/status?tenant=${OTHER}`,
    });
    expect(status.statusCode).toBe(404);
    const logout = await ctx.app.inject({
      method: "POST",
      url: "/telegram/sessions/marketing/logout",
      payload: { tenantId: OTHER },
    });
    expect(logout.statusCode).toBe(404);

    const mine = await ctx.app.inject({ url: `/telegram/sessions?tenant=${TENANT}` });
    const theirs = await ctx.app.inject({ url: `/telegram/sessions?tenant=${OTHER}` });
    expect(mine.json().sessions.map((s: { id: string }) => s.id)).toEqual([
      "marketing",
      "solar",
    ]);
    expect(theirs.json().sessions.map((s: { id: string }) => s.id)).toEqual([
      "solar",
    ]);
  });

  it("senha: valida o tamanho e recusa fora de hora (409)", async () => {
    const ctx = build();
    const long = await ctx.app.inject({
      method: "POST",
      url: "/telegram/sessions/marketing/password",
      payload: { tenantId: TENANT, password: "x".repeat(257) },
    });
    expect(long.statusCode).toBe(400);
    expect(long.body).not.toContain("xxxx");

    const early = await ctx.app.inject({
      method: "POST",
      url: "/telegram/sessions/marketing/password",
      payload: { tenantId: TENANT, password: "abc" },
    });
    expect(early.statusCode).toBe(409);
    expect(early.json().errorCode).toBe("TG_NOT_WAITING_PASSWORD");
  });

  it("logout depois de conectar: revogado", async () => {
    const ctx = build();
    await startLogin(ctx);
    await ctx.fake.last().scan();
    await until(() => ctx.manager.get("marketing").state().status === "connected");
    const res = await ctx.app.inject({
      method: "POST",
      url: "/telegram/sessions/marketing/logout",
      payload: { tenantId: TENANT },
    });
    expect(res.json()).toEqual({ ok: true, hadSession: true, revoked: true });
  });
});
