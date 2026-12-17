/**
 * Anúncio em HTML (Feature-039): cor, gradiente e movimento por CSS, sem
 * JavaScript. Três camadas, nesta ordem: recusa na entrada
 * (`validateAnnouncementHtml`), documento montado no servidor com CSP
 * (`buildAnnouncementFrame`) e isolamento no cliente (iframe `sandbox` sem
 * scripts, ver `SandboxedHtmlFrame`). Módulo puro.
 */

export const ANNOUNCEMENT_HTML_MAX = 8000;

/** Altura fixa do iframe por formato (um iframe isolado não se mede). */
export const ANNOUNCEMENT_FRAME_HEIGHT = {
  STRIP: 44,
  CORNER: 180,
  MODAL: 320,
} as const;

const FORBIDDEN_TAGS =
  /<\s*\/?\s*(script|iframe|frame|frameset|object|embed|applet|form|input|textarea|select|button|link|meta|base|title|head|html|body|noscript|template|portal|audio|video|source|track)\b/i;
const EVENT_ATTR = /[\s"'/]on[a-z]+\s*=/i;
const COMMENT_OR_CDATA = /<!--|<!\[CDATA\[|<\?/;
const CSS_DANGER =
  /@import|expression\s*\(|behavior\s*:|-moz-binding|@charset/i;
const ATTR =
  /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
const CSS_URL = /url\(\s*(['"]?)([^)]*?)\1\s*\)/gi;
const DATA_IMAGE = /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i;
const HTTPS_URL = /^https:\/\/\S+$/i;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;

const URL_ATTRS = new Set(["href", "src"]);
const BLOCKED_ATTRS = new Set([
  "srcset",
  "action",
  "formaction",
  "poster",
  "background",
  "xlink:href",
  "ping",
]);

function allowedUrl(value: string, attr: string): boolean {
  const v = value.trim();
  if (attr === "href") return HTTPS_URL.test(v) || v === "#";
  return HTTPS_URL.test(v) || DATA_IMAGE.test(v);
}

/** Devolve a lista de problemas; vazia = aceito. */
export function validateAnnouncementHtml(html: string): string[] {
  const issues: string[] = [];
  if (html.length > ANNOUNCEMENT_HTML_MAX) {
    issues.push(`HTML acima de ${ANNOUNCEMENT_HTML_MAX} caracteres`);
  }
  if (CONTROL.test(html)) issues.push("caractere de controle");
  if (COMMENT_OR_CDATA.test(html)) {
    issues.push("comentário, CDATA e instruções não são permitidos");
  }
  const tag = FORBIDDEN_TAGS.exec(html);
  if (tag) issues.push(`tag não permitida: <${tag[1].toLowerCase()}>`);
  if (EVENT_ATTR.test(html)) issues.push("atributos on… não são permitidos");
  if (/javascript\s*:|vbscript\s*:/i.test(html)) {
    issues.push("javascript: não é permitido");
  }
  if (CSS_DANGER.test(html)) issues.push("CSS não permitido (@import etc.)");

  for (const m of html.matchAll(ATTR)) {
    const name = m[1].toLowerCase();
    const value = m[3] ?? m[4] ?? m[5] ?? "";
    if (BLOCKED_ATTRS.has(name)) {
      issues.push(`atributo não permitido: ${name}`);
    } else if (URL_ATTRS.has(name) && !allowedUrl(value, name)) {
      issues.push(`${name} só aceita https:// (ou imagem embutida em src)`);
    }
  }
  for (const m of html.matchAll(CSS_URL)) {
    const value = m[2].trim();
    if (!HTTPS_URL.test(value) && !DATA_IMAGE.test(value)) {
      issues.push("url() só aceita https:// ou imagem embutida");
    }
  }
  return [...new Set(issues)];
}

const CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; font-src data:; form-action 'none'; base-uri 'none'";

/**
 * Documento completo para `iframe srcdoc`. Todo `<a>` abre em nova aba (o
 * `target` entra antes de qualquer outro atributo: o primeiro vence).
 */
export function buildAnnouncementFrame(html: string): string {
  const body = html.replace(
    /<a\b/gi,
    '<a target="_blank" rel="noopener noreferrer"',
  );
  return (
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">` +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<style>html,body{margin:0;padding:0;height:100%;overflow:hidden;" +
    "font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif}" +
    "@media (prefers-reduced-motion:reduce){*{animation:none!important;" +
    "transition:none!important}}</style></head><body>" +
    body +
    "</body></html>"
  );
}

/** Modelos do editor (todos passam em `validateAnnouncementHtml`). */
export const ANNOUNCEMENT_HTML_TEMPLATES = [
  {
    id: "faixa-gradiente",
    label: "Faixa com gradiente animado",
    format: "STRIP",
    html:
      "<style>.f{display:flex;align-items:center;justify-content:center;gap:10px;height:100%;color:#fff;font-weight:600;font-size:14px;" +
      "background:linear-gradient(90deg,#0f2a5a,#2563eb,#c9a227,#0f2a5a);background-size:300% 100%;animation:m 8s linear infinite}" +
      "@keyframes m{to{background-position:300% 0}}a{color:#fff}</style>" +
      '<div class="f">Oferta por tempo limitado — <a href="https://leadforgedigital.com.br">saiba mais</a></div>',
  },
  {
    id: "cartao-pulsante",
    label: "Cartão com destaque pulsante",
    format: "CORNER",
    html:
      "<style>.c{box-sizing:border-box;height:100%;padding:16px;background:#0f2a5a;color:#fff;border-radius:12px;border:2px solid #c9a227}" +
      "h3{margin:0 0 6px;font-size:16px;color:#c9a227}p{margin:0 0 10px;font-size:13px}" +
      ".b{display:inline-block;padding:8px 14px;border-radius:8px;background:#c9a227;color:#0f2a5a;font-weight:700;text-decoration:none;animation:p 1.6s ease-in-out infinite}" +
      "@keyframes p{50%{transform:scale(1.06)}}</style>" +
      '<div class="c"><h3>Novidade no painel</h3><p>Conheça o novo recurso.</p><a class="b" href="https://leadforgedigital.com.br">Ver agora</a></div>',
  },
  {
    id: "popup-destaque",
    label: "Popup de campanha",
    format: "MODAL",
    html:
      "<style>.m{box-sizing:border-box;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;color:#fff;" +
      "background:radial-gradient(circle at 30% 20%,#2563eb,#0f2a5a 70%)}" +
      "h2{margin:0 0 8px;font-size:26px;animation:s .8s ease-out both}p{margin:0 0 16px;font-size:15px;opacity:.9}" +
      ".b{padding:10px 22px;border-radius:999px;background:#c9a227;color:#0f2a5a;font-weight:700;text-decoration:none}" +
      "@keyframes s{from{opacity:0;transform:translateY(12px)}}</style>" +
      '<div class="m"><h2>Campanha especial</h2><p>Condições exclusivas para você.</p><a class="b" href="https://leadforgedigital.com.br">Aproveitar</a></div>',
  },
] as const;

/**
 * Texto livre dentro do código: o validador olha padrões no HTML inteiro (por
 * exemplo `on…=`, `src=`, `javascript:`, `@import`), então só letras, números
 * e pontuação simples ficam legíveis; o resto vira entidade numérica e o
 * texto nunca vira marcação nem dispara o validador.
 */
function escapeText(text: string): string {
  return text.replace(
    /[^\p{L}\p{N} \n.,!?%]/gu,
    (ch) => `&#${ch.codePointAt(0)};`,
  );
}

/** Atributo com endereço já conferido (https, sem espaço). */
function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Anúncios passaram a ser só em código: converte um anúncio antigo (título,
 * texto e link) num HTML equivalente, no visual da marca, para o admin
 * revisar antes de salvar. O texto entra escapado; link só se for https.
 */
export function announcementHtmlFromText(
  input: {
    title: string;
    body: string;
    linkLabel?: string | null;
    linkUrl?: string | null;
  },
  format: keyof typeof ANNOUNCEMENT_FRAME_HEIGHT,
): string {
  const title = escapeText(input.title.trim());
  const body = escapeText(input.body.trim());
  const url = input.linkUrl?.trim() ?? "";
  const link =
    HTTPS_URL.test(url) && input.linkLabel?.trim()
      ? `<a class="b" href="${escapeAttr(url)}">${escapeText(input.linkLabel.trim())}</a>`
      : "";
  if (format === "STRIP") {
    return (
      "<style>.f{display:flex;align-items:center;justify-content:center;gap:8px;height:100%;padding:0 12px;" +
      "background:#0f2a5a;color:#fff;font-size:14px;white-space:nowrap;overflow:hidden}" +
      ".f span{overflow:hidden;text-overflow:ellipsis}.b{color:#c9a227;font-weight:700}</style>" +
      `<div class="f"><strong>${title}</strong>${body ? `<span>${body}</span>` : ""}${link}</div>`
    );
  }
  return (
    "<style>.c{box-sizing:border-box;height:100%;padding:16px;background:#0f2a5a;color:#fff;border-radius:12px}" +
    "h3{margin:0 0 6px;font-size:16px;color:#c9a227}p{margin:0 0 12px;font-size:13px;white-space:pre-line}" +
    ".b{display:inline-block;padding:8px 14px;border-radius:8px;background:#c9a227;color:#0f2a5a;font-weight:700;text-decoration:none}</style>" +
    `<div class="c"><h3>${title}</h3>${body ? `<p>${body}</p>` : ""}${link}</div>`
  );
}
