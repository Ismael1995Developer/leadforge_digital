/**
 * Layout de e-mail com a MARCA DO PRODUTO (Feature-037): logo no topo, filete
 * de destaque, cartão branco, botão na cor da marca e rodapé discreto. É a
 * variação com tema de `shell.ts` (navy/laranja da agência), que continua
 * intacto para os e-mails da agência.
 *
 * Tabelas e estilo inline (Gmail, Outlook, celular); 600px. Texto dinâmico
 * entra já escapado pelo chamador (`escapeHtml` de `lib/shared/html`); aqui só
 * se escapam os campos do próprio layout (título, preheader, rótulos).
 */

import { escapeHtml } from "@backend/lib/shared/html";

export interface EmailTheme {
  /** Nome do produto (alt do logo, título do documento). */
  name: string;
  /** Cor principal: título, botão, links. */
  primary: string;
  /** Destaque: filete do topo, borda do bloco de oferta. */
  accent: string;
  /** Destaque legível sobre branco (texto de etiqueta). */
  accentText: string;
  /** Fundo claro do bloco de destaque. */
  accentSoft: string;
  /** Fundo da página. */
  canvas: string;
  /** Texto secundário. */
  muted: string;
  /** URL ABSOLUTA do logo (imagem hospedada, nunca anexo). */
  logoUrl: string;
  logoWidth: number;
  logoHeight: number;
  /** Linha do rodapé, ex.: "LegisPro · um produto LeadForge Digital". */
  footerBrand: string;
}

export interface BrandedEmailInput {
  /** Texto da prévia na caixa de entrada (não aparece no corpo). */
  preheader: string;
  title: string;
  /** HTML do corpo, já escapado. */
  inner: string;
  footerNote: string;
}

export function brandedEmailShell(
  theme: EmailTheme,
  input: BrandedEmailInput,
): string {
  const font =
    "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/><meta name="color-scheme" content="light"/><title>${escapeHtml(theme.name)}</title></head>
<body style="margin:0;padding:0;background:${theme.canvas};font-family:${font};color:#1f2937;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;line-height:1px;">${escapeHtml(input.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${theme.canvas};padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;">
        <tr><td style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 1px 3px rgba(15,42,90,.08);border:1px solid #e5e7eb;">
          <div style="height:5px;line-height:5px;font-size:0;background:${theme.accent};">&nbsp;</div>
          <div style="padding:24px 36px 0;text-align:center;border-bottom:1px solid #eef0f4;">
            <img src="${theme.logoUrl}" width="${theme.logoWidth}" height="${theme.logoHeight}" alt="${escapeHtml(theme.name)}" style="display:inline-block;border:0;outline:none;width:${theme.logoWidth}px;height:auto;max-width:100%;margin:0 0 16px;"/>
          </div>
          <div style="padding:32px 36px 32px;">
            <h1 style="margin:0 0 20px;font-size:24px;line-height:1.3;font-weight:700;color:${theme.primary};">${escapeHtml(input.title)}</h1>
            ${input.inner}
          </div>
        </td></tr>
        <tr><td align="center" style="padding:24px 16px 0;font-size:12px;line-height:1.6;color:${theme.muted};">
          <strong style="color:${theme.primary};">${escapeHtml(theme.footerBrand)}</strong><br/>
          ${escapeHtml(input.footerNote)}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

/** Parágrafo do corpo (HTML já escapado). */
export function brandedParagraph(html: string): string {
  return `<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:#1f2937;">${html}</p>`;
}

/** Botão principal + o endereço por extenso para quem não consegue clicar. */
export function brandedButton(
  theme: EmailTheme,
  href: string,
  label: string,
): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 12px;"><tr><td style="border-radius:10px;background:${theme.primary};">
      <a href="${href}" style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">${escapeHtml(label)}</a>
    </td></tr></table>
    <p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:${theme.muted};">Se o botão não abrir, copie este endereço no navegador:<br/><a href="${href}" style="color:${theme.primary};word-break:break-all;">${escapeHtml(href)}</a></p>`;
}

/** Resumo em tabela (rótulo → valor; valores já escapados). */
export function brandedSummary(
  theme: EmailTheme,
  rows: ReadonlyArray<readonly [string, string]>,
): string {
  const body = rows
    .map(
      ([label, value], i) =>
        `<tr><td style="padding:12px 16px;font-size:13px;color:${theme.muted};${i > 0 ? "border-top:1px solid #e5e7eb;" : ""}">${escapeHtml(label)}</td><td align="right" style="padding:12px 16px;font-size:14px;font-weight:600;color:${theme.primary};${i > 0 ? "border-top:1px solid #e5e7eb;" : ""}">${value}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;border:1px solid #e5e7eb;border-radius:12px;background:${theme.canvas};margin:4px 0 8px;">${body}</table>`;
}

/**
 * Bloco de destaque (oferta de upgrade): etiqueta, título, lista curta e link.
 * Todo o texto entra já escapado.
 */
export function brandedHighlight(
  theme: EmailTheme,
  input: {
    eyebrow: string;
    title: string;
    text: string;
    bullets: readonly string[];
    href: string;
    cta: string;
  },
): string {
  const bullets = input.bullets.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:12px 0 0;">${input.bullets
        .map(
          (b) =>
            `<tr><td valign="top" style="padding:3px 8px 3px 0;font-size:14px;color:${theme.accentText};">&#10003;</td><td style="padding:3px 0;font-size:14px;line-height:1.5;color:#1f2937;">${b}</td></tr>`,
        )
        .join("")}</table>`
    : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;margin:32px 0 0;border-collapse:separate;border:1px solid ${theme.accent};border-radius:14px;background:${theme.accentSoft};">
    <tr><td style="padding:22px 24px;">
      <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${theme.accentText};">${input.eyebrow}</p>
      <p style="margin:0 0 6px;font-size:18px;font-weight:700;line-height:1.35;color:${theme.primary};">${input.title}</p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:#374151;">${input.text}</p>
      ${bullets}
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:18px 0 0;"><tr><td style="border-radius:10px;border:2px solid ${theme.primary};">
        <a href="${input.href}" style="display:inline-block;padding:10px 22px;font-size:14px;font-weight:700;color:${theme.primary};text-decoration:none;">${input.cta}</a>
      </td></tr></table>
    </td></tr>
  </table>`;
}
