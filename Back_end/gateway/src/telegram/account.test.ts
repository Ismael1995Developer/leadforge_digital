import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "../logger";
import {
  NotWaitingPasswordError,
  TelegramAccount,
  TenantMismatchError,
  type TelegramTiming,
} from "./account";
import { TelegramSessionStore } from "./session-store";
import { fakeFactory, rpcError, until, USER, type FakeBehavior } from "./test-helpers";

const TENANT = "leadforge";
const OTHER = "outro-tenant";
const FAST: Partial<TelegramTiming> = {
  qrLoginMs: 2000,
  passwordMs: 2000,
  settleMs: 500,
  healthCheckMs: 60_000,
  retryBaseMs: 30,
  retryMaxMs: 60,
  logoutMs: 200,
};

const dirs: string[] = [];
const accounts: TelegramAccount[] = [];

afterEach(() => {
  for (const a of accounts.splice(0)) a.shutdown();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function setup(opts: {
  behavior?: FakeBehavior;
  timing?: Partial<TelegramTiming>;
  dir?: string;
  key?: Buffer;
} = {}) {
  const dir = opts.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "tg-acc-"));
  if (!opts.dir) dirs.push(dir);
  const key = opts.key ?? randomBytes(32);
  const store = new TelegramSessionStore(dir, "marketing", key);
  const fake = fakeFactory(opts.behavior);
  const account = new TelegramAccount("marketing", {
    store,
    createClient: fake.factory,
    timing: { ...FAST, ...opts.timing },
  });
  accounts.push(account);
  return { dir, key, store, fake, account };
}

/** Sobe uma conta já conectada (QR escaneado, sem 2FA). */
async function connected(opts: Parameters<typeof setup>[0] = {}) {
  const ctx = setup(opts);
  const pending = ctx.account.start(TENANT);
  await until(() => Boolean(ctx.fake.last()?.handlers));
  ctx.fake.last().emitQr();
  await pending;
  await ctx.fake.last().scan();
  await until(() => ctx.account.state().status === "connected");
  return ctx;
}

describe("login por QR", () => {
  it("start responde com o QR e o renova", async () => {
    const { account, fake } = setup();
    const pending = account.start(TENANT);
    await until(() => Boolean(fake.last()?.handlers));
    const token = fake.last().emitQr();
    const state = await pending;
    expect(state.status).toBe("qr_ready");
    expect(state.qr).toBe(`tg://login?token=${token.toString("base64url")}`);

    const renewed = fake.last().emitQr();
    expect(account.state().qr).toContain(renewed.toString("base64url"));
  });

  it("escaneado sem 2FA: conecta, grava a sessão cifrada e prende ao tenant", async () => {
    const { account, store, fake } = await connected();
    expect(account.state().me).toEqual(USER);
    expect(account.state().qr).toBeUndefined();
    expect(store.read(TENANT)).toBe(fake.last().savedSession);
    expect(fs.readFileSync(store.file, "utf8")).not.toContain(fake.last().savedSession);
    expect(account.ownerTenant()).toBe(TENANT);
  });

  it("clicar de novo durante o login não abre um segundo cliente", async () => {
    const { account, fake } = setup();
    const first = account.start(TENANT);
    await until(() => Boolean(fake.last()?.handlers));
    fake.last().emitQr();
    await first;
    await account.start(TENANT);
    expect(fake.clients).toHaveLength(1);
  });

  it("2FA: pede a senha, recusa a errada e conecta com a certa", async () => {
    const { account, fake } = setup();
    const pending = account.start(TENANT);
    await until(() => Boolean(fake.last()?.handlers));
    fake.last().emitQr();
    await pending;
    void fake.last().scan({ password: "certa-123" });
    await until(() => account.state().status === "password_needed");

    const wrong = await account.submitPassword(TENANT, "errada");
    expect(wrong.status).toBe("password_needed");
    expect(wrong.error?.code).toBe("PASSWORD_INVALID");

    await until(() => {
      try {
        // o "GramJS" falso volta a pedir a senha logo depois do erro
        return (account as unknown as { passwordWaiter: unknown }).passwordWaiter !== null;
      } catch {
        return false;
      }
    });
    const ok = await account.submitPassword(TENANT, "certa-123");
    expect(ok.status).toBe("connected");
    expect(JSON.stringify(account.state())).not.toContain("certa-123");
  });

  it("senha fora de hora: NotWaitingPasswordError", async () => {
    const { account } = setup();
    await expect(account.submitPassword(TENANT, "x")).rejects.toBeInstanceOf(
      NotWaitingPasswordError,
    );
  });

  it("QR sem leitura expira, solta o cliente e não grava nada", async () => {
    const { account, fake, store } = setup({ timing: { qrLoginMs: 60 } });
    const pending = account.start(TENANT);
    await until(() => Boolean(fake.last()?.handlers));
    fake.last().emitQr();
    await pending;
    await until(() => account.state().status === "disconnected");
    expect(account.state().error?.code).toBe("QR_EXPIRED");
    expect(fake.last().destroyed).toBe(true);
    expect(store.exists()).toBe(false);
    expect(account.ownerTenant()).toBeNull();
  });

  it("senha não enviada a tempo encerra o login", async () => {
    const { account, fake } = setup({ timing: { passwordMs: 60 } });
    const pending = account.start(TENANT);
    await until(() => Boolean(fake.last()?.handlers));
    fake.last().emitQr();
    await pending;
    void fake.last().scan({ password: "x" });
    await until(() => account.state().error?.code === "PASSWORD_TIMEOUT");
    expect(account.state().status).toBe("disconnected");
  });

  it("FLOOD_WAIT na conexão vira erro com o tempo de espera", async () => {
    const { account } = setup({
      behavior: { connectError: rpcError("FLOOD_WAIT_120", 120) },
    });
    const state = await account.start(TENANT);
    expect(state.status).toBe("error");
    expect(state.error).toMatchObject({ code: "FLOOD_WAIT", retryAfterSeconds: 120 });
  });
});

describe("tenant", () => {
  it("login de um tenant não é visível nem acionável por outro", async () => {
    const { account, fake } = setup();
    const pending = account.start(TENANT);
    await until(() => Boolean(fake.last()?.handlers));
    fake.last().emitQr();
    await pending;
    expect(account.canAccess(OTHER)).toBe(false);
    await expect(account.start(OTHER)).rejects.toBeInstanceOf(TenantMismatchError);
    await expect(account.logout(OTHER)).rejects.toBeInstanceOf(TenantMismatchError);
  });

  it("sessão salva continua presa ao tenant depois de reiniciar", async () => {
    const first = await connected();
    first.account.shutdown();
    const again = setup({ dir: first.dir, key: first.key });
    expect(again.account.canAccess(OTHER)).toBe(false);
    expect(again.account.canAccess(TENANT)).toBe(true);
  });
});

describe("reinício e falhas de sessão", () => {
  it("reinício: retoma com a sessão decifrada, sem novo QR", async () => {
    const first = await connected();
    const saved = first.fake.last().savedSession;
    first.account.shutdown();

    const again = setup({ dir: first.dir, key: first.key });
    await again.account.resumeOnBoot();
    expect(again.account.state().status).toBe("connected");
    expect(again.fake.last().session).toBe(saved);
  });

  it("sessão revogada no celular: apaga e pede nova conexão", async () => {
    const first = await connected();
    first.account.shutdown();
    const again = setup({
      dir: first.dir,
      key: first.key,
      behavior: { getMeError: rpcError("AUTH_KEY_UNREGISTERED") },
    });
    await again.account.resumeOnBoot();
    expect(again.account.state()).toMatchObject({
      status: "disconnected",
      error: { code: "AUTH_REVOKED" },
    });
    expect(again.store.exists()).toBe(false);
  });

  it("sem rede no boot: erro e nova tentativa automática", async () => {
    const first = await connected();
    first.account.shutdown();
    const again = setup({
      dir: first.dir,
      key: first.key,
      behavior: { connectError: Object.assign(new Error("x"), { code: "ECONNREFUSED" }) },
    });
    await again.account.resumeOnBoot();
    expect(again.account.state()).toMatchObject({
      status: "error",
      error: { code: "NETWORK", retryable: true },
    });
    again.fake.behavior.connectError = undefined;
    await until(() => again.account.state().status === "connected");
    expect(again.store.exists()).toBe(true);
  });

  it("chave trocada: SESSION_UNREADABLE sem apagar; desconectar limpa", async () => {
    const first = await connected();
    first.account.shutdown();
    const again = setup({ dir: first.dir, key: randomBytes(32) });
    await again.account.resumeOnBoot();
    expect(again.account.state().error).toMatchObject({
      code: "SESSION_UNREADABLE",
      retryable: false,
    });
    expect(again.store.exists()).toBe(true);
    const result = await again.account.logout(TENANT);
    expect(result).toEqual({ hadSession: true, revoked: false });
    expect(again.store.exists()).toBe(false);
  });

  it("revogação detectada com a conta conectada (checagem periódica)", async () => {
    const ctx = await connected({ timing: { healthCheckMs: 30 } });
    ctx.fake.last().behavior.getMeError = rpcError("SESSION_REVOKED");
    await until(() => ctx.account.state().status === "disconnected");
    expect(ctx.account.state().error?.code).toBe("AUTH_REVOKED");
    expect(ctx.store.exists()).toBe(false);
  });
});

describe("desconectar", () => {
  it("revoga no Telegram, solta o cliente e apaga a sessão", async () => {
    const { account, fake, store } = await connected();
    const client = fake.last();
    const result = await account.logout(TENANT);
    expect(result).toEqual({ hadSession: true, revoked: true });
    expect(client.loggedOut).toBe(true);
    expect(client.destroyed).toBe(true);
    expect(store.exists()).toBe(false);
    expect(account.state()).toMatchObject({ status: "disconnected" });
    expect(account.state().me).toBeUndefined();
  });

  it("Telegram fora do ar: apaga mesmo assim e avisa que não revogou", async () => {
    const { account, fake, store } = await connected();
    fake.last().behavior.logOutError = Object.assign(new Error("x"), {
      code: "ETIMEDOUT",
    });
    const result = await account.logout(TENANT);
    expect(result).toEqual({ hadSession: true, revoked: false });
    expect(store.exists()).toBe(false);
  });

  it("durante o QR: cancela o login, nada a revogar", async () => {
    const { account, fake } = setup();
    const pending = account.start(TENANT);
    await until(() => Boolean(fake.last()?.handlers));
    fake.last().emitQr();
    await pending;
    const result = await account.logout(TENANT);
    expect(result).toEqual({ hadSession: false, revoked: false });
    expect(fake.last().destroyed).toBe(true);
    expect(account.ownerTenant()).toBeNull();
  });
});

describe("logs", () => {
  it("nunca levam sessão, senha, token do QR nem nome da conta", async () => {
    const lines: string[] = [];
    for (const level of ["info", "warn", "error"] as const) {
      vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
        lines.push(JSON.stringify(args));
      }) as never);
    }
    const { account, fake } = setup();
    const pending = account.start(TENANT);
    await until(() => Boolean(fake.last()?.handlers));
    const token = fake.last().emitQr();
    await pending;
    void fake.last().scan({ password: "senha-secreta-9" });
    await until(() => account.state().status === "password_needed");
    await account.submitPassword(TENANT, "senha-secreta-9");
    await account.logout(TENANT);

    const all = lines.join("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const secret of [
      fake.last().savedSession,
      "senha-secreta-9",
      token.toString("base64url"),
      USER.name,
      USER.username!,
    ]) {
      expect(all).not.toContain(secret);
    }
  });
});
