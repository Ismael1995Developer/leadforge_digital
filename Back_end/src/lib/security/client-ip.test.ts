import { afterEach, describe, expect, it, vi } from "vitest";

function headers(values: Record<string, string>) {
  return { get: (name: string) => values[name.toLowerCase()] ?? null };
}

// O aviso é "uma vez por processo": cada teste de aviso usa um módulo novo.
async function fresh() {
  vi.resetModules();
  return import("./client-ip");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseTrustedProxy", () => {
  it("lê os contratos aceitos e trata o resto como none", async () => {
    const { parseTrustedProxy } = await fresh();
    expect(parseTrustedProxy("x-real-ip")).toEqual({ kind: "x-real-ip" });
    expect(parseTrustedProxy(" Cloudflare ")).toEqual({ kind: "x-real-ip" });
    expect(parseTrustedProxy("xff:2")).toEqual({ kind: "xff", hops: 2 });
    for (const raw of [
      undefined,
      "",
      "none",
      "xff:0",
      "xff:11",
      "cf",
      "true",
    ]) {
      expect(parseTrustedProxy(raw)).toEqual({ kind: "none" });
    }
  });
});

describe("normalizeIp", () => {
  it("aceita IPv4 decimal e recusa formas ambíguas", async () => {
    const { normalizeIp } = await fresh();
    expect(normalizeIp(" 198.51.100.10 ")).toBe("198.51.100.10");
    for (const raw of [
      "256.1.1.1",
      "01.2.3.4",
      "1.2.3",
      "0x7f.0.0.1",
      "1.2.3.4:443",
      "1.2.3.4 5.6.7.8",
      "",
      null,
    ]) {
      expect(normalizeIp(raw)).toBeNull();
    }
  });

  it("aceita IPv6 e devolve a forma canônica", async () => {
    const { normalizeIp } = await fresh();
    expect(normalizeIp("2001:DB8:abcd:12::7")).toBe("2001:db8:abcd:12::7");
    expect(normalizeIp("2001:db8:0:0:0:0:0:1")).toBe("2001:db8::1");
    expect(normalizeIp("[2001:db8::1]")).toBe("2001:db8::1");
    expect(normalizeIp("fe80::1%eth0")).toBe("fe80::1");
    expect(normalizeIp("::ffff:198.51.100.10")).toBe("198.51.100.10");
    for (const raw of ["1:2:3:4:5:6:7:8:9", "2001:db8::g", "[::1]:80", ":::"]) {
      expect(normalizeIp(raw)).toBeNull();
    }
  });
});

describe("resolveClientIp", () => {
  const forjado = {
    "cf-connecting-ip": "192.0.2.99",
    "x-forwarded-for": "192.0.2.98, 198.51.100.10",
  };

  it("x-real-ip: só o cabeçalho do proxy, nunca CF-Connecting-IP ou XFF", async () => {
    const { resolveClientIp } = await fresh();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = { TRUSTED_PROXY: "x-real-ip" };
    expect(
      resolveClientIp(
        headers({ ...forjado, "x-real-ip": "198.51.100.10" }),
        env,
      ),
    ).toBe("198.51.100.10");
    expect(resolveClientIp(headers(forjado), env)).toBeNull();
  });

  it("xff:N: a N-ésima entrada a partir da direita", async () => {
    const { resolveClientIp } = await fresh();
    const h = headers({
      "x-forwarded-for": "192.0.2.1, 198.51.100.10, 10.0.0.2",
    });
    expect(resolveClientIp(h, { TRUSTED_PROXY: "xff:1" })).toBe("10.0.0.2");
    expect(resolveClientIp(h, { TRUSTED_PROXY: "xff:2" })).toBe(
      "198.51.100.10",
    );
    expect(
      resolveClientIp(headers({ "x-forwarded-for": "10.0.0.2" }), {
        TRUSTED_PROXY: "xff:2",
      }),
    ).toBeNull();
  });

  it("recusa cabeçalho grande demais e XFF com saltos demais", async () => {
    const { resolveClientIp } = await fresh();
    const longo = headers({ "x-real-ip": "1".repeat(600) });
    expect(resolveClientIp(longo, { TRUSTED_PROXY: "x-real-ip" })).toBeNull();
    const saltos = Array.from({ length: 21 }, (_, i) => `10.0.0.${i}`).join(
      ",",
    );
    expect(
      resolveClientIp(headers({ "x-forwarded-for": saltos }), {
        TRUSTED_PROXY: "xff:1",
      }),
    ).toBeNull();
  });

  it("sem contrato: nada vale; em produção avisa uma vez, sem IP no log", async () => {
    const { resolveClientIp } = await fresh();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const h = headers({ ...forjado, "x-real-ip": "198.51.100.10" });
    expect(resolveClientIp(h, {})).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    resolveClientIp(h, { NODE_ENV: "production" });
    resolveClientIp(h, { NODE_ENV: "production" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
  });

  it("X-Real-IP diferente de CF-Connecting-IP: mantém o do proxy e avisa uma vez", async () => {
    const { resolveClientIp } = await fresh();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = { TRUSTED_PROXY: "cloudflare" };
    const igual = headers({
      "x-real-ip": "2001:db8::7",
      "cf-connecting-ip": "2001:DB8:0::7",
    });
    expect(resolveClientIp(igual, env)).toBe("2001:db8::7");
    expect(warn).not.toHaveBeenCalled();
    const diverge = headers({ "x-real-ip": "198.51.100.10", ...forjado });
    expect(resolveClientIp(diverge, env)).toBe("198.51.100.10");
    expect(resolveClientIp(diverge, env)).toBe("198.51.100.10");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toMatch(/192\.0\.2|198\.51/);
  });
});
