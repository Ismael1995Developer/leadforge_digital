/**
 * Busca HTTP(S) de uma URL INFORMADA POR TERCEIRO (formulário público) sem
 * virar porta de entrada para a rede interna (SSRF).
 *
 * Política:
 *  - só `http:`/`https:`, portas 80/443, sem usuário/senha na URL;
 *  - o nome é resolvido AQUI e TODOS os endereços devolvidos precisam ser
 *    públicos (loopback, privado, link-local, CGNAT, multicast, reservado,
 *    metadata de nuvem e os equivalentes IPv6 — inclusive IPv4 embutido em
 *    IPv6 — são recusados);
 *  - a conexão é feita no IP JÁ VALIDADO (`lookup` fixado), então um DNS que
 *    muda entre a checagem e a conexão (rebinding) não escapa;
 *  - redirecionamento é seguido no máximo `MAX_REDIRECTS` vezes e CADA destino
 *    passa de novo por toda a validação;
 *  - sem cookie, sem `Authorization`, nenhum cabeçalho interno; só um
 *    User-Agent próprio;
 *  - timeout total e teto de bytes lidos (a conexão é derrubada ao passar);
 *  - devolve o início do corpo para extrair sinais — quem chama NUNCA devolve
 *    o corpo ao visitante (o endpoint não é proxy).
 */

import { BlockList, isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";

export class UnsafeUrlError extends Error {
  constructor(message = "Endereço não permitido.") {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

const MAX_REDIRECTS = 3;
const ALLOWED_PORTS = new Set(["", "80", "443"]);

// Faixas que NUNCA são destino legítimo de uma busca pública.
const BLOCKED = new BlockList();
const V4: Array<[string, number]> = [
  ["0.0.0.0", 8], // "esta rede"
  ["10.0.0.0", 8], // privada
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local + metadata de nuvem (169.254.169.254)
  ["172.16.0.0", 12], // privada
  ["192.0.0.0", 24], // IETF
  ["192.0.2.0", 24], // documentação
  ["192.168.0.0", 16], // privada
  ["198.18.0.0", 15], // benchmark
  ["198.51.100.0", 24], // documentação
  ["203.0.113.0", 24], // documentação
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reservado + broadcast
];
for (const [net, prefix] of V4) BLOCKED.addSubnet(net, prefix, "ipv4");
const V6: Array<[string, number]> = [
  ["::", 128], // não especificado
  ["::1", 128], // loopback
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
  ["2001:db8::", 32], // documentação
  ["2001::", 32], // Teredo
  ["64:ff9b::", 96], // NAT64 (IPv4 embutido)
  ["2002::", 16], // 6to4 (IPv4 embutido)
  ["100::", 64], // descarte
];
for (const [net, prefix] of V6) BLOCKED.addSubnet(net, prefix, "ipv6");

/** `true` se o endereço (literal) é não público. Inválido também é bloqueado. */
export function isBlockedIp(address: string): boolean {
  // Colchetes do `URL.hostname` de IPv6 e zona de escopo (`%eth0`).
  const raw = address.replace(/^\[|\]$/g, "").split("%")[0];
  const family = isIP(raw);
  if (family === 0) return true;
  // IPv4-mapeado (`::ffff:a.b.c.d`) é checado pelas regras de IPv4.
  return BLOCKED.check(raw, family === 4 ? "ipv4" : "ipv6");
}

const BLOCKED_NAME_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".lan",
  ".home.arpa",
];

/** Checagem SÍNCRONA do texto da URL (sem DNS). Primeira barreira, barata. */
export function isPublicHttpUrl(u: URL): boolean {
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  if (!ALLOWED_PORTS.has(u.port)) return false;

  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  if (host === "localhost" || host === "metadata") return false;
  if (BLOCKED_NAME_SUFFIXES.some((s) => host.endsWith(s))) return false;

  // IP literal (v4, v6 ou forma abreviada que o `URL` já normalizou).
  const bare = host.replace(/^\[|\]$/g, "");
  if (isIP(bare) !== 0) return !isBlockedIp(bare);

  // Nome: exige domínio real (ao menos um ponto) — host de 1 rótulo é rede interna.
  return host.includes(".");
}

export interface SafeFetchResult {
  status: number;
  /** URL final, depois dos redirecionamentos (sempre pública). */
  finalUrl: string;
  /** Início do corpo (até `maxBytes`), como texto. */
  body: string;
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  userAgent: string;
  /** Só testes: troca o DNS. */
  resolve?: (hostname: string) => Promise<string[]>;
  /** Só testes: troca o transporte. Recebe o IP JÁ validado. */
  transport?: (
    url: URL,
    address: string,
    opts: { timeoutMs: number; maxBytes: number; userAgent: string },
  ) => Promise<{ status: number; location: string | null; body: string }>;
}

async function defaultResolve(hostname: string): Promise<string[]> {
  const found = await dnsLookup(hostname, { all: true, verbatim: true });
  return found.map((f) => f.address);
}

/** Resolve e exige que TODOS os endereços sejam públicos; devolve o primeiro. */
export async function resolvePublicAddress(
  hostname: string,
  resolve: (h: string) => Promise<string[]> = defaultResolve,
): Promise<string> {
  const bare = hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(bare) !== 0 ? [bare] : await resolve(bare);
  if (addresses.length === 0 || addresses.some(isBlockedIp)) {
    throw new UnsafeUrlError();
  }
  return addresses[0];
}

export function nodeTransport(
  url: URL,
  address: string,
  opts: { timeoutMs: number; maxBytes: number; userAgent: string },
): Promise<{ status: number; location: string | null; body: string }> {
  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: {
          "user-agent": opts.userAgent,
          accept: "text/html,*/*",
          "accept-encoding": "identity",
        },
        // Conecta no IP validado; o nome só segue para Host/SNI.
        lookup: (_host, _options, cb) => {
          const family = isIP(address);
          // `all: true` pode ser pedido por versões novas do Node.
          if ((_options as { all?: boolean })?.all) {
            (cb as unknown as (e: null, r: unknown[]) => void)(null, [
              { address, family },
            ]);
          } else {
            cb(null, address, family);
          }
        },
        timeout: opts.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () =>
          resolve({
            status: res.statusCode ?? 0,
            location:
              typeof res.headers.location === "string"
                ? res.headers.location
                : null,
            body: Buffer.concat(chunks)
              .toString("utf8")
              .slice(0, opts.maxBytes),
          });
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          chunks.push(chunk);
          if (size >= opts.maxBytes) {
            finish();
            req.destroy();
          }
        });
        res.on("end", finish);
        res.on("error", () => finish());
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}

export async function safeFetchPublicText(
  rawUrl: string | URL,
  options: SafeFetchOptions,
): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxBytes = options.maxBytes ?? 300_000;
  const transport = options.transport ?? nodeTransport;
  const deadline = Date.now() + timeoutMs;

  let current = typeof rawUrl === "string" ? new URL(rawUrl) : rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isPublicHttpUrl(current)) throw new UnsafeUrlError();
    const address = await resolvePublicAddress(
      current.hostname,
      options.resolve,
    );
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("timeout");

    const res = await transport(current, address, {
      timeoutMs: remaining,
      maxBytes,
      userAgent: options.userAgent,
    });

    if (res.status >= 300 && res.status < 400 && res.location) {
      // Cada destino volta ao topo do laço: protocolo, porta, nome e DNS.
      current = new URL(res.location, current);
      continue;
    }
    return { status: res.status, finalUrl: current.href, body: res.body };
  }
  throw new UnsafeUrlError("Redirecionamentos demais.");
}
