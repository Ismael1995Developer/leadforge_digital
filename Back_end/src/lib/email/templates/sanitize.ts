/**
 * Sanitização HTML para templates transacionais — Etapa 9A.
 *
 * Biblioteca: `sanitize-html` 2.17.0 (MIT) — madura, Node-first, allowlist.
 * bodyTemplate = FRAGMENTO de conteúdo (não documento HTML completo).
 * Layout/header/branding ficam no código (`wrapTicketOpenedEmailFragment`).
 */

import sanitizeHtml from "sanitize-html";
import { BadRequestError } from "@backend/lib/api";

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;
const TOKEN_PREFIX = "lfph";

/** Tags permitidas no fragmento de conteúdo (override). Sem img/style/svg. */
export const TRANSACTIONAL_EMAIL_ALLOWED_TAGS = [
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "div",
  "span",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "a",
] as const;

const ALLOWED_ATTRIBUTES: Record<string, string[]> = {
  a: ["href", "title"],
  td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan"],
};

export interface SanitizeTransactionalResult {
  html: string;
  /** true se a sanitização removeu ou alterou conteúdo perigoso/inválido. */
  stripped: boolean;
}

/**
 * Garante que o admin envia só o fragmento de conteúdo — não um e-mail completo.
 */
export function assertEmailBodyIsFragment(body: string): void {
  if (/<!DOCTYPE|<html\b|<head\b|<body\b|<meta\b|<link\b/i.test(body)) {
    throw new BadRequestError(
      "Informe apenas o conteúdo do e-mail (fragmento). Header, branding e estrutura HTML ficam no sistema.",
    );
  }
}

function protectPlaceholders(html: string): {
  protectedHtml: string;
  tokens: Map<string, string>;
} {
  const tokens = new Map<string, string>();
  let i = 0;
  const protectedHtml = html.replace(PLACEHOLDER_RE, (full) => {
    const token = `${TOKEN_PREFIX}${i++}z`;
    tokens.set(token, full);
    return token;
  });
  return { protectedHtml, tokens };
}

function restorePlaceholders(
  html: string,
  tokens: Map<string, string>,
): string {
  let out = html;
  for (const [token, original] of tokens) {
    out = out.split(token).join(original);
  }
  return out;
}

/**
 * Sanitiza fragmento HTML de template transacional.
 * Protocolos em href: apenas https e mailto.
 */
export function sanitizeTransactionalEmailHtml(
  dirty: string,
): SanitizeTransactionalResult {
  assertEmailBodyIsFragment(dirty);
  const { protectedHtml, tokens } = protectPlaceholders(dirty);

  const cleaned = sanitizeHtml(protectedHtml, {
    allowedTags: [...TRANSACTIONAL_EMAIL_ALLOWED_TAGS],
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedSchemes: ["https", "mailto"],
    allowedSchemesByTag: {
      a: ["https", "mailto"],
    },
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    allowedStyles: {},
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", {}),
    },
  });

  const html = restorePlaceholders(cleaned, tokens);
  const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
  const stripped =
    normalize(restorePlaceholders(protectedHtml, tokens)).length !==
      normalize(html).length ||
    /<(script|iframe|object|embed|form|input|button|svg|style|meta|link|video|audio)\b/i.test(
      dirty,
    ) ||
    /\son[a-z]+\s*=/i.test(dirty) ||
    /javascript\s*:/i.test(dirty) ||
    /data\s*:/i.test(dirty) ||
    /vbscript\s*:/i.test(dirty);

  return { html, stripped };
}

/** Valida que um valor interpolável em href é URL segura (https ou mailto). */
export function assertSafeHrefUrl(raw: string): string {
  const value = raw.trim();
  if (!value) {
    throw new Error("URL de template vazia.");
  }
  if (/[\r\n\u0000]/.test(value)) {
    throw new Error("URL de template inválida.");
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("URL de template inválida.");
  }
  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "https:" && protocol !== "mailto:") {
    throw new Error("Protocolo de URL não permitido no template.");
  }
  if (protocol === "mailto:" && /[%\\]|javascript/i.test(value)) {
    throw new Error("mailto inválido no template.");
  }
  return value;
}
