/**
 * Auditor de presença digital (sem IA). Faz UMA requisição HTTP ao site e
 * extrai sinais do HTML (SSL, velocidade, SEO básico, mobile, contato...).
 * Usado pela página pública /diagnostico como isca de captação.
 *
 * Cuidados: timeout curto, bloqueio de alvos internos (SSRF), leitura limitada.
 */

import type { CheckStatus, DiagnosticCheck, DiagnosticResult } from "./types";

const TIMEOUT_MS = 8000;
const MAX_HTML = 300_000;
const UA =
  "Mozilla/5.0 (compatible; LeadForgeDiagnostico/1.0; +https://leadforge.digital)";

/** Normaliza a entrada do usuário em uma URL (assume https se faltar esquema). */
export function normalizeSiteUrl(raw: string): URL | null {
  const s = raw.trim();
  if (!s) return null;
  const withScheme = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    return new URL(withScheme);
  } catch {
    return null;
  }
}

/** Bloqueia alvos não-públicos (localhost, IPs privados) — proteção SSRF. */
export function isPublicHttpUrl(u: URL): boolean {
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  )
    return false;
  if (
    host === "::1" ||
    host.startsWith("fe80") ||
    host.startsWith("fc") ||
    host.startsWith("fd")
  )
    return false;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    return true; // IP público literal
  }
  return host.includes("."); // exige um domínio real (não host de 1 rótulo)
}

async function fetchWithTimeout(url: string): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: { "user-agent": UA, accept: "text/html,*/*" },
    });
  } finally {
    clearTimeout(t);
  }
}

/** Pesos relativos de cada item (a nota é normalizada para 0–100). */
const WEIGHTS: Record<string, number> = {
  https: 14,
  speed: 14,
  viewport: 14,
  title: 12,
  description: 12,
  contato: 12,
  og: 8,
  analytics: 8,
  h1: 8,
  favicon: 6,
};

function score(checks: DiagnosticCheck[]): number {
  let earned = 0;
  let total = 0;
  for (const c of checks) {
    const w = WEIGHTS[c.id] ?? 0;
    total += w;
    earned += c.status === "pass" ? w : c.status === "warn" ? w / 2 : 0;
  }
  return total === 0 ? 0 : Math.round((earned / total) * 100);
}

function summaryFor(reachable: boolean, s: number): string {
  if (!reachable)
    return "Não encontramos seu site no ar — isso costuma ser uma grande oportunidade.";
  if (s >= 80) return "Boa presença digital — poucos ajustes a fazer.";
  if (s >= 60) return "Presença ok, mas há pontos importantes a melhorar.";
  if (s >= 40) return "Vários pontos precisam de atenção.";
  return "Presença digital fraca — há muito a ganhar com ajustes.";
}

function metaContent(html: string, name: string): string | null {
  // Tenta name="..." content="..." e a ordem inversa.
  const re1 = new RegExp(
    `<meta[^>]+name=["']${name}["'][^>]*content=["']([^"']*)["']`,
    "i",
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]*name=["']${name}["']`,
    "i",
  );
  return html.match(re1)?.[1] ?? html.match(re2)?.[1] ?? null;
}

function mk(
  id: string,
  label: string,
  status: CheckStatus,
  detail: string,
): DiagnosticCheck {
  return { id, label, status, detail };
}

/** Executa o diagnóstico de um site já normalizado e validado como público. */
export async function auditSite(input: URL): Promise<DiagnosticResult> {
  const path = `${input.pathname}${input.search}`;
  let res: Response | null = null;
  let httpsOk = false;
  let start = Date.now();

  // 1) tenta HTTPS
  try {
    start = Date.now();
    res = await fetchWithTimeout(`https://${input.host}${path}`);
    httpsOk = true;
  } catch {
    res = null;
  }
  // 2) fallback HTTP (site sem SSL)
  if (!res) {
    try {
      start = Date.now();
      res = await fetchWithTimeout(`http://${input.host}${path}`);
    } catch {
      res = null;
    }
  }

  if (!res) {
    return {
      url: input.href,
      reachable: false,
      score: 0,
      responseMs: null,
      checks: [
        mk(
          "online",
          "Site no ar",
          "fail",
          "Não conseguimos acessar este endereço.",
        ),
      ],
      summary: summaryFor(false, 0),
    };
  }

  const responseMs = Date.now() - start;
  const html = (await res.text().catch(() => "")).slice(0, MAX_HTML);

  const checks: DiagnosticCheck[] = [];

  // HTTPS / SSL
  checks.push(
    httpsOk
      ? mk("https", "Conexão segura (HTTPS)", "pass", "Certificado SSL ativo.")
      : mk(
          "https",
          "Conexão segura (HTTPS)",
          "fail",
          "O site não respondeu em HTTPS — navegadores marcam como inseguro.",
        ),
  );

  // Velocidade
  checks.push(
    responseMs < 1500
      ? mk("speed", "Velocidade", "pass", `Resposta em ${responseMs} ms.`)
      : responseMs < 3500
        ? mk(
            "speed",
            "Velocidade",
            "warn",
            `Resposta em ${responseMs} ms — dá pra melhorar.`,
          )
        : mk(
            "speed",
            "Velocidade",
            "fail",
            `Resposta lenta (${responseMs} ms).`,
          ),
  );

  // Mobile / viewport
  checks.push(
    /<meta[^>]+name=["']viewport["']/i.test(html)
      ? mk(
          "viewport",
          "Adaptado para celular",
          "pass",
          "Tag de viewport presente.",
        )
      : mk(
          "viewport",
          "Adaptado para celular",
          "fail",
          "Sem meta viewport — provavelmente não responsivo no celular.",
        ),
  );

  // Título
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim();
  checks.push(
    title && title.length >= 3
      ? mk("title", "Título (SEO)", "pass", `"${title.slice(0, 60)}"`)
      : mk("title", "Título (SEO)", "fail", "Sem título — ruim para o Google."),
  );

  // Meta description
  const desc = metaContent(html, "description")?.trim();
  checks.push(
    desc && desc.length >= 20
      ? mk(
          "description",
          "Descrição (SEO)",
          "pass",
          "Meta description presente.",
        )
      : desc
        ? mk("description", "Descrição (SEO)", "warn", "Descrição muito curta.")
        : mk("description", "Descrição (SEO)", "fail", "Sem meta description."),
  );

  // Canal de contato
  checks.push(
    /(wa\.me|api\.whatsapp\.com|whatsapp|href=["']tel:)/i.test(html)
      ? mk(
          "contato",
          "Canal de contato",
          "pass",
          "WhatsApp/telefone encontrado.",
        )
      : mk(
          "contato",
          "Canal de contato",
          "fail",
          "Não achamos WhatsApp/telefone clicável.",
        ),
  );

  // Open Graph (compartilhamento social)
  checks.push(
    /<meta[^>]+property=["']og:(title|image|description)["']/i.test(html)
      ? mk(
          "og",
          "Compartilhamento social",
          "pass",
          "Tags Open Graph presentes.",
        )
      : mk(
          "og",
          "Compartilhamento social",
          "fail",
          "Sem Open Graph — links ficam sem prévia em redes/WhatsApp.",
        ),
  );

  // Rastreamento (Analytics / Pixel)
  checks.push(
    /(googletagmanager\.com|google-analytics\.com|gtag\(|connect\.facebook\.net|fbq\()/i.test(
      html,
    )
      ? mk("analytics", "Rastreamento", "pass", "Analytics/Pixel detectado.")
      : mk(
          "analytics",
          "Rastreamento",
          "warn",
          "Sem Analytics/Pixel — você não mede de onde vêm os clientes.",
        ),
  );

  // H1
  checks.push(
    /<h1[\s>]/i.test(html)
      ? mk("h1", "Título principal (H1)", "pass", "H1 presente.")
      : mk("h1", "Título principal (H1)", "warn", "Sem H1 claro na página."),
  );

  // Favicon
  checks.push(
    /<link[^>]+rel=["'][^"']*icon[^"']*["']/i.test(html)
      ? mk("favicon", "Ícone do site", "pass", "Favicon declarado.")
      : mk("favicon", "Ícone do site", "warn", "Sem favicon declarado."),
  );

  const s = score(checks);
  return {
    url: res.url || input.href,
    reachable: true,
    score: s,
    responseMs,
    checks,
    summary: summaryFor(true, s),
  };
}
