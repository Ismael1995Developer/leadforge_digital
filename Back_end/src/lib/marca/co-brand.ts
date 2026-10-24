/**
 * Cabeçalho de e-mail com identidade visual co-branded.
 *
 * Decisão do proprietário (2026-09-23): o logo do Space (LeadForge/Ultratech/
 * MyFamily) fica em destaque — nunca é substituído pelo do cliente — e o
 * cliente é apresentado como PARCEIRO: nome sempre que houver, logo do
 * cliente só quando ele tiver enviado um (selo secundário, menor).
 *
 * Função pura, sem I/O: quem chama já resolveu as duas URLs de logo (ou
 * `null`). Mantém o fallback visual de sempre — sem logo nenhum, o cabeçalho
 * é idêntico ao que já existia antes desta função (nome do Space em texto).
 */

import { escapeHtml } from "@backend/lib/shared/html";

export interface CoBrandHeaderParams {
  spaceName: string;
  /** `null` = Space sem logo salvo — cai no texto de sempre. */
  spaceLogoUrl: string | null;
  /** `null` = comunicação sem cliente vinculado — sem selo de parceria. */
  clientName: string | null;
  /** `null` = cliente sem logo enviado — parceria só em texto. */
  clientLogoUrl: string | null;
}

export function coBrandHeaderHtml(params: CoBrandHeaderParams): string {
  const { spaceName, spaceLogoUrl, clientName, clientLogoUrl } = params;

  const primary = spaceLogoUrl
    ? `<img src="${escapeHtml(spaceLogoUrl)}" alt="${escapeHtml(spaceName)}" height="36" style="display:block;max-height:36px;" />`
    : `<p style="margin:6px 0 0;font-size:13px;opacity:.8;">${escapeHtml(spaceName)}</p>`;

  // Sem cliente vinculado (ex.: fatura sem Client) — cabeçalho de sempre,
  // sem selo de parceria nenhum.
  if (!clientName) return primary;

  const partnerBadge = clientLogoUrl
    ? `<img src="${escapeHtml(clientLogoUrl)}" alt="${escapeHtml(clientName)}" height="16" style="display:inline-block;vertical-align:middle;max-height:16px;margin-right:6px;border-radius:3px;" />`
    : "";

  const partnerLine = `<p style="margin:8px 0 0;font-size:11px;opacity:.75;">${partnerBadge}Em parceria com <strong>${escapeHtml(clientName)}</strong></p>`;

  return `${primary}${partnerLine}`;
}
