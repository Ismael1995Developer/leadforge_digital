/**
 * Tema dos e-mails do LegisPro (Feature-037). Cores da marca copiadas de
 * `legispro/src/config/brand.ts` (BRAND_COLORS; os repositórios não se
 * importam). O logo é o mesmo que o site da LeadForge já serve em
 * `/brand/legispro/logo.png` (640×480, fundo branco).
 *
 * Só o LegisPro tem tema por enquanto (decisão D4 da Feature-037): os e-mails
 * do Flow seguem no layout de antes.
 */

import type { EmailTheme } from "@backend/lib/email/layout/branded-shell";

export const LEGISPRO_PRODUCT_KEY = "erp_juridico";

export function legisproEmailTheme(base: string): EmailTheme {
  return {
    name: "LegisPro",
    primary: "#0F2A5A",
    accent: "#C9A227",
    accentText: "#8A6D12",
    accentSoft: "#FBF7EA",
    canvas: "#F7F8FA",
    muted: "#5B6B82",
    logoUrl: `${base}/brand/legispro/logo.png`,
    logoWidth: 148,
    logoHeight: 111,
    footerBrand: "LegisPro · um produto LeadForge Digital",
  };
}

/** Tema do produto, ou `null` quando o produto ainda usa o layout simples. */
export function productEmailTheme(
  productKey: string | null | undefined,
  base: string,
): EmailTheme | null {
  return productKey === LEGISPRO_PRODUCT_KEY ? legisproEmailTheme(base) : null;
}
