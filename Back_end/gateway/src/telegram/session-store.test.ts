import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { decryptSession, encryptSession } from "./session-crypto";
import { SessionUnreadableError, TelegramSessionStore } from "./session-store";

const KEY = randomBytes(32);
const SESSION = "1BQANOTEuMTA4LjU2LjE1MwG7-sessao-de-teste";
const dirs: string[] = [];

function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tg-store-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("cifra da sessão", () => {
  it("ida e volta com a mesma chave, tenant e espaço", () => {
    const payload = encryptSession(SESSION, KEY, "leadforge", "marketing");
    expect(payload).not.toContain(SESSION);
    expect(decryptSession(payload, KEY, "leadforge", "marketing")).toBe(SESSION);
  });

  it("não abre com outra chave, outro tenant ou outro espaço", () => {
    const payload = encryptSession(SESSION, KEY, "leadforge", "marketing");
    expect(decryptSession(payload, randomBytes(32), "leadforge", "marketing")).toBeNull();
    expect(decryptSession(payload, KEY, "outro", "marketing")).toBeNull();
    expect(decryptSession(payload, KEY, "leadforge", "solar")).toBeNull();
  });

  it("recusa conteúdo adulterado ou truncado", () => {
    const buf = Buffer.from(encryptSession(SESSION, KEY, "t", "s"), "base64");
    buf.writeUInt8(buf.readUInt8(buf.length - 1) ^ 0xff, buf.length - 1);
    expect(decryptSession(buf.toString("base64"), KEY, "t", "s")).toBeNull();
    expect(decryptSession("abc", KEY, "t", "s")).toBeNull();
  });

  it("cada gravação usa um IV novo", () => {
    expect(encryptSession(SESSION, KEY, "t", "s")).not.toBe(
      encryptSession(SESSION, KEY, "t", "s"),
    );
  });
});

describe("TelegramSessionStore", () => {
  it("grava cifrado, sem o texto puro no disco, e lê de volta", () => {
    const store = new TelegramSessionStore(tmpDir(), "marketing", KEY);
    store.write("leadforge", SESSION);
    expect(store.file).toMatch(/telegram[\\/]marketing[\\/]session\.enc$/);
    expect(fs.readFileSync(store.file, "utf8")).not.toContain(SESSION);
    expect(store.boundTenant()).toBe("leadforge");
    expect(store.read("leadforge")).toBe(SESSION);
  });

  it.skipIf(process.platform === "win32")("arquivo 600 e pasta 700", () => {
    const store = new TelegramSessionStore(tmpDir(), "marketing", KEY);
    store.write("leadforge", SESSION);
    expect(fs.statSync(store.file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(store.file)).mode & 0o777).toBe(0o700);
  });

  it("não lê para outro tenant nem com o tenant do arquivo adulterado", () => {
    const store = new TelegramSessionStore(tmpDir(), "marketing", KEY);
    store.write("leadforge", SESSION);
    expect(() => store.read("outro")).toThrow(SessionUnreadableError);

    const raw = JSON.parse(fs.readFileSync(store.file, "utf8"));
    fs.writeFileSync(store.file, JSON.stringify({ ...raw, tenantId: "outro" }));
    expect(() => store.read("outro")).toThrow(SessionUnreadableError);
  });

  it("chave trocada: sessão ilegível, arquivo preservado", () => {
    const dir = tmpDir();
    new TelegramSessionStore(dir, "marketing", KEY).write("leadforge", SESSION);
    const other = new TelegramSessionStore(dir, "marketing", randomBytes(32));
    expect(() => other.read("leadforge")).toThrow(SessionUnreadableError);
    expect(other.exists()).toBe(true);
  });

  it("wipe remove o arquivo; arquivo corrompido não tem dono", () => {
    const store = new TelegramSessionStore(tmpDir(), "marketing", KEY);
    store.write("leadforge", SESSION);
    store.wipe();
    expect(store.exists()).toBe(false);
    expect(() => store.wipe()).not.toThrow();

    store.write("leadforge", SESSION);
    fs.writeFileSync(store.file, "lixo");
    expect(store.boundTenant()).toBeNull();
  });
});
