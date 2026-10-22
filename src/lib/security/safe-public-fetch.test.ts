import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  UnsafeUrlError,
  isBlockedIp,
  isPublicHttpUrl,
  nodeTransport,
  resolvePublicAddress,
  safeFetchPublicText,
} from "./safe-public-fetch";

const UA = "teste";
const pub = (u: string) => isPublicHttpUrl(new URL(u));

describe("isBlockedIp", () => {
  it.each([
    "127.0.0.1",
    "127.1.2.3",
    "0.0.0.0",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254", // metadata de nuvem
    "169.254.0.1",
    "100.64.0.1", // CGNAT
    "224.0.0.1", // multicast
    "255.255.255.255",
    "198.18.0.1",
    "::",
    "::1",
    "fe80::1",
    "fc00::1",
    "fd12:3456::1",
    "ff02::1",
    "::ffff:127.0.0.1", // IPv4 mapeado
    "::ffff:10.0.0.1",
    "64:ff9b::7f00:1", // NAT64 → 127.0.0.1
    "[::1]",
    "isto-nao-e-ip",
  ])("bloqueia %s", (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "93.184.216.34", "172.32.0.1", "2606:4700:4700::1111"])(
    "libera público %s",
    (ip) => {
      expect(isBlockedIp(ip)).toBe(false);
    },
  );
});

describe("isPublicHttpUrl (texto da URL)", () => {
  it("aceita site público comum", () => {
    expect(pub("https://exemplo.com.br/")).toBe(true);
    expect(pub("http://www.exemplo.com.br/loja?x=1")).toBe(true);
  });

  it.each([
    "http://localhost/",
    "http://LOCALHOST./",
    "http://app.localhost/",
    "http://127.0.0.1/",
    "http://127.1/", // forma abreviada: o URL normaliza para 127.0.0.1
    "http://2130706433/", // decimal
    "http://0x7f000001/", // hexa
    "http://[::1]/",
    "http://[::ffff:7f00:1]/",
    "http://10.1.2.3/",
    "http://172.16.5.5/",
    "http://192.168.0.10/",
    "http://169.254.169.254/latest/meta-data/",
    "http://metadata.google.internal/",
    "http://metadata/",
    "http://servidor.local/",
    "http://intranet/",
    "http://exemplo.com:8080/",
    "http://exemplo.com:6379/",
    "http://user:pass@exemplo.com/",
    "ftp://exemplo.com/",
    "file:///etc/passwd",
    "gopher://exemplo.com/",
  ])("recusa %s", (u) => {
    expect(pub(u)).toBe(false);
  });
});

describe("resolvePublicAddress", () => {
  it("DNS público → devolve o endereço", async () => {
    await expect(
      resolvePublicAddress("exemplo.com", async () => ["93.184.216.34"]),
    ).resolves.toBe("93.184.216.34");
  });

  it("DNS público → IP privado: recusa", async () => {
    await expect(
      resolvePublicAddress("exemplo.com", async () => ["10.0.0.7"]),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it("valida TODOS os endereços (um público + um privado = recusa)", async () => {
    await expect(
      resolvePublicAddress("exemplo.com", async () => [
        "93.184.216.34",
        "127.0.0.1",
      ]),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(
      resolvePublicAddress("exemplo.com", async () => ["93.184.216.34", "::1"]),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it("sem endereço: recusa", async () => {
    await expect(
      resolvePublicAddress("exemplo.com", async () => []),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
  });
});

describe("safeFetchPublicText", () => {
  const ok = (body = "<html></html>") =>
    vi.fn<
      (
        url: URL,
        address: string,
      ) => Promise<{ status: number; location: string | null; body: string }>
    >(async () => ({ status: 200, location: null, body }));

  it("URL pública válida: conecta no IP validado e devolve o corpo", async () => {
    const transport = ok("oi");
    const r = await safeFetchPublicText("https://exemplo.com/p?q=1", {
      userAgent: UA,
      resolve: async () => ["93.184.216.34"],
      transport,
    });
    expect(r).toEqual({
      status: 200,
      finalUrl: "https://exemplo.com/p?q=1",
      body: "oi",
    });
    expect(transport.mock.calls[0][1]).toBe("93.184.216.34");
  });

  it("DNS público → IP privado: nenhuma conexão é aberta", async () => {
    const transport = ok();
    await expect(
      safeFetchPublicText("https://exemplo.com/", {
        userAgent: UA,
        resolve: async () => ["192.168.0.5"],
        transport,
      }),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    "http://127.0.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://interno.exemplo.com/", // resolve para IP privado
  ])("redirect público → %s: recusa antes de conectar", async (destino) => {
    const transport = vi.fn(async (url: URL) =>
      url.hostname === "exemplo.com"
        ? { status: 302, location: destino, body: "" }
        : { status: 200, location: null, body: "SEGREDO" },
    );
    await expect(
      safeFetchPublicText("https://exemplo.com/", {
        userAgent: UA,
        resolve: async (h) =>
          h === "interno.exemplo.com" ? ["10.0.0.9"] : ["93.184.216.34"],
        transport,
      }),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
    expect(transport).toHaveBeenCalledTimes(1); // só o primeiro salto
  });

  it("redirect público → público é seguido e a URL final é a do último salto", async () => {
    const transport = vi.fn(async (url: URL) =>
      url.hostname === "exemplo.com"
        ? { status: 301, location: "https://www.exemplo.com/home", body: "" }
        : { status: 200, location: null, body: "ok" },
    );
    const r = await safeFetchPublicText("http://exemplo.com/", {
      userAgent: UA,
      resolve: async () => ["93.184.216.34"],
      transport,
    });
    expect(r.finalUrl).toBe("https://www.exemplo.com/home");
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("redirect relativo é resolvido contra a URL atual", async () => {
    let n = 0;
    const transport = vi.fn(async () =>
      n++ === 0
        ? { status: 302, location: "/novo", body: "" }
        : { status: 200, location: null, body: "" },
    );
    const r = await safeFetchPublicText("https://exemplo.com/a", {
      userAgent: UA,
      resolve: async () => ["93.184.216.34"],
      transport,
    });
    expect(r.finalUrl).toBe("https://exemplo.com/novo");
  });

  it("cadeia de redirects infinita é cortada", async () => {
    const transport = vi.fn(async () => ({
      status: 302,
      location: "https://exemplo.com/loop",
      body: "",
    }));
    await expect(
      safeFetchPublicText("https://exemplo.com/", {
        userAgent: UA,
        resolve: async () => ["93.184.216.34"],
        transport,
      }),
    ).rejects.toThrow(/Redirecionamentos/);
    expect(transport.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("redirect para esquema ou porta proibidos é recusado", async () => {
    for (const location of ["file:///etc/passwd", "http://exemplo.com:6379/"]) {
      const transport = vi.fn(async () => ({
        status: 302,
        location,
        body: "",
      }));
      await expect(
        safeFetchPublicText("https://exemplo.com/", {
          userAgent: UA,
          resolve: async () => ["93.184.216.34"],
          transport,
        }),
      ).rejects.toBeInstanceOf(UnsafeUrlError);
    }
  });
});

describe("nodeTransport (conexão real em servidor efêmero próprio)", () => {
  let server: http.Server;
  let port = 0;
  let seenHost = "";
  let seenHeaders: http.IncomingHttpHeaders = {};

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seenHost = String(req.headers.host);
      seenHeaders = req.headers;
      if (req.url === "/redirect") {
        res.writeHead(302, { location: "http://exemplo.com/destino" });
        return res.end();
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end("x".repeat(5000));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });

  it("conecta no IP fixado (o nome só vai no Host), sem cookie nem Authorization, e corta no teto", async () => {
    const url = new URL(`http://nome-que-nao-resolve.test:${port}/p`);
    const r = await nodeTransport(url, "127.0.0.1", {
      timeoutMs: 3000,
      maxBytes: 1000,
      userAgent: "agente-teste",
    });
    expect(r.status).toBe(200);
    expect(r.body.length).toBe(1000);
    expect(seenHost).toBe(`nome-que-nao-resolve.test:${port}`);
    expect(seenHeaders["user-agent"]).toBe("agente-teste");
    expect(seenHeaders.cookie).toBeUndefined();
    expect(seenHeaders.authorization).toBeUndefined();
  });

  it("devolve o Location sem segui-lo", async () => {
    const url = new URL(`http://nome-que-nao-resolve.test:${port}/redirect`);
    const r = await nodeTransport(url, "127.0.0.1", {
      timeoutMs: 3000,
      maxBytes: 1000,
      userAgent: "a",
    });
    expect(r.status).toBe(302);
    expect(r.location).toBe("http://exemplo.com/destino");
  });
});
