/**
 * IP do cliente, num lugar só (SEC-009, `cybersecurity/padrao-de-seguranca.md`).
 *
 * Cabeçalho de IP só vale quando foi escrito por um proxy da cadeia declarada
 * em `TRUSTED_PROXY`. Nenhum cabeçalho vale sem o contrato:
 *   - `x-real-ip`  → só `X-Real-IP`. O proxy reverso SOBRESCREVE esse
 *                    cabeçalho com o endereço que ele mesmo resolveu.
 *   - `cloudflare` → nome antigo da mesma cadeia (Cloudflare → proxy reverso,
 *                    que resolve o IP real pelas faixas oficiais da
 *                    Cloudflare → app). Lê só `X-Real-IP`. `CF-Connecting-IP`
 *                    nunca é lido direto: quem chega à origem sem passar
 *                    pela Cloudflare escreve o que quiser nele.
 *   - `xff:N`      → a N-ésima entrada de `X-Forwarded-For` a partir da
 *                    DIREITA (N proxies confiáveis que anexam). Nunca a da
 *                    esquerda, que é a do cliente.
 *   - `none`/vazio/desconhecido → nenhum cabeçalho; o IP fica desconhecido.
 *
 * O endereço é validado (IPv4 ou IPv6, sem porta nem lixo) e devolvido
 * inteiro: serve para limite de tentativas, trilha de aceite/assinatura e
 * Meta CAPI. Origem não validável → `null`.
 *
 * Roda em Node e no Edge (o middleware importa `public-origin.ts`).
 */

export type TrustedProxyMode =
  | { kind: "none" }
  | { kind: "x-real-ip" }
  | { kind: "xff"; hops: number };

type HeaderSource = { get(name: string): string | null };
type ProxyEnv = { TRUSTED_PROXY?: string; NODE_ENV?: string };

/** Cabeçalho maior que isto é recusado (bytes ≈ caracteres). */
const MAX_HEADER_LENGTH = 512;
/** Mais saltos que isto em `X-Forwarded-For` é abuso. */
const MAX_XFF_HOPS = 20;
/** Maior endereço textual válido (IPv6 com IPv4 embutido). */
const MAX_IP_LENGTH = 45;

/** Lê o contrato. Valor desconhecido vira `none` (seguro). */
export function parseTrustedProxy(raw: string | undefined): TrustedProxyMode {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "x-real-ip" || value === "cloudflare") {
    return { kind: "x-real-ip" };
  }
  const xff = /^xff:(\d{1,2})$/.exec(value);
  if (xff) {
    const hops = Number(xff[1]);
    if (hops >= 1 && hops <= 10) return { kind: "xff", hops };
  }
  return { kind: "none" };
}

const IPV4 =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6_CHARS = /^[0-9a-f:.]+$/;

/** IPv6 canônico (minúsculo, comprimido) pelo parser WHATWG, ou `null`. */
function canonicalIpv6(value: string): string | null {
  if (!value.includes(":") || !IPV6_CHARS.test(value)) return null;
  try {
    const host = new URL(`http://[${value}]/`).hostname;
    return host.startsWith("[") && host.endsWith("]")
      ? host.slice(1, -1)
      : null;
  } catch {
    return null;
  }
}

/**
 * Normaliza e valida UM endereço; `null` se não for IPv4/IPv6. Aceita IPv6
 * entre colchetes, tira a zona (`%eth0`) e converte IPv4 mapeado
 * (`::ffff:1.2.3.4`). Recusa porta, espaço interno e lixo.
 */
export function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim().toLowerCase();
  if (!value || value.length > MAX_IP_LENGTH + 2) return null;
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);
  const zone = value.indexOf("%");
  if (zone >= 0) value = value.slice(0, zone);
  if (value.length > MAX_IP_LENGTH) return null;

  if (IPV4.test(value)) return value;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value);
  if (mapped) return IPV4.test(mapped[1]) ? mapped[1] : null;
  return canonicalIpv6(value);
}

function headerValue(headers: HeaderSource, name: string): string | null {
  const value = headers.get(name);
  if (value === null || value.length > MAX_HEADER_LENGTH) return null;
  return value;
}

/** IP do cliente segundo o contrato, ou `null` se não der para validar. */
export function resolveClientIp(
  headers: HeaderSource,
  env: ProxyEnv = process.env,
): string | null {
  const mode = parseTrustedProxy(env.TRUSTED_PROXY);
  switch (mode.kind) {
    case "x-real-ip": {
      const ip = normalizeIp(headerValue(headers, "x-real-ip"));
      if (ip) warnIfCloudflareDiverges(headers, ip);
      return ip;
    }
    case "xff": {
      const raw = headerValue(headers, "x-forwarded-for");
      if (!raw) return null;
      const hops = raw.split(",").map((part) => part.trim());
      if (hops.length > MAX_XFF_HOPS || hops.length < mode.hops) return null;
      return normalizeIp(hops[hops.length - mode.hops]);
    }
    default:
      if (env.NODE_ENV === "production") warnOnce("sem-contrato");
      return null;
  }
}

/**
 * Pela Cloudflare, o proxy grava em `X-Real-IP` o mesmo endereço de
 * `CF-Connecting-IP`. Divergência = acesso que não veio pela Cloudflare ou
 * proxy resolvendo o IP pelo cabeçalho errado. O IP lido não muda; só avisa
 * (uma vez por processo, sem gravar endereço no log).
 */
function warnIfCloudflareDiverges(headers: HeaderSource, ip: string): void {
  const cf = normalizeIp(headerValue(headers, "cf-connecting-ip"));
  if (cf && cf !== ip) warnOnce("divergente");
}

const MESSAGES = {
  "sem-contrato":
    "[seguranca] TRUSTED_PROXY não definido: nenhum cabeçalho de IP é aceito e os limites por IP ficam num balde só. Ver SEC-009.",
  divergente:
    "[seguranca] X-Real-IP diferente de CF-Connecting-IP: confira se o proxy resolve o IP real pela Cloudflare. Ver SEC-009.",
} as const;

const warned = new Set<keyof typeof MESSAGES>();
function warnOnce(kind: keyof typeof MESSAGES): void {
  if (warned.has(kind)) return;
  warned.add(kind);
  console.warn(MESSAGES[kind]);
}
