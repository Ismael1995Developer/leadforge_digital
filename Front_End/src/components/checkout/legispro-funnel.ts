/**
 * Eventos do funil do LegisPro no navegador.
 *
 * Vão só para o dataset 1484249093573500, com `trackSingle`. O pixel
 * institucional não recebe Purchase desta venda.
 * Sem o aceite de marketing da landing ou da LeadForge, nada é enviado.
 *
 * Pix aprovado depois que a pessoa fechou a aba não dispara aqui. Isso fica
 * para um envio pelo servidor (CAPI), ainda sem token.
 */

import { hasLiveMarketingConsent } from "@backend/lib/tracking/cookieConsent";
import type { SignupPlanChoice } from "@backend/lib/saas-signup/destination";

export const LEGISPRO_FUNNEL_PIXEL_ID = "1484249093573500";
export const ATTRIBUTION_COOKIE = "lp_meta_attr";
const PURCHASE_PREFIX = "lf_lp_purchase_";
const SUBSCRIBE_PREFIX = "lf_lp_subscribe_";
const LEGISPRO_CONSENT_COOKIE = "lp_mkt_consent";
const CHECKOUT_PREFIX = "lf_lp_ic_";
const FB_COOKIE = /^fb\.1\.\d{10,}\.[\w-]{1,180}$/;
const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "fbclid",
] as const;

type Fbq = NonNullable<Window["fbq"]>;

export interface PaidCharge {
  id: string;
  status: string;
  amountCents: number;
  currency?: string | null;
}

export function parseAttributionCookie(
  raw: string | null | undefined,
): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const record: Record<string, string> = {};
    for (const key of UTM_KEYS) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value !== "string" || !value.trim() || value.length > 200) {
        continue;
      }
      if (value.includes("@")) continue;
      record[key] = value.trim();
    }
    const fbp = (parsed as Record<string, unknown>).fbp;
    const fbc = (parsed as Record<string, unknown>).fbc;
    if (typeof fbp === "string" && FB_COOKIE.test(fbp)) record.fbp = fbp;
    if (typeof fbc === "string" && FB_COOKIE.test(fbc)) record.fbc = fbc;
    return record;
  } catch {
    return {};
  }
}

export function readAttributionFromDocument(): Record<string, string> {
  if (typeof document === "undefined") return {};
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${ATTRIBUTION_COOKIE}=`));
  if (!match) return {};
  try {
    return parseAttributionCookie(
      decodeURIComponent(match.slice(ATTRIBUTION_COOKIE.length + 1)),
    );
  } catch {
    return {};
  }
}

/** `true` na primeira vez. A recarga encontra a chave e não dispara de novo. */
export function claimOnce(
  storage: Pick<Storage, "getItem" | "setItem">,
  key: string,
): boolean {
  if (storage.getItem(key) === "1") return false;
  storage.setItem(key, "1");
  return true;
}

export function buildInitiateCheckoutParams(
  plan: SignupPlanChoice,
  attribution: Record<string, string>,
): Record<string, unknown> {
  const campaign: Record<string, string> = {};
  for (const [key, value] of Object.entries(attribution)) {
    if (key === "fbp" || key === "fbc") continue;
    campaign[key] = value;
  }
  return {
    content_name: plan.plano,
    content_ids: [`erp_juridico:${plan.plano}:${plan.ciclo}`],
    content_type: "product",
    content_category: plan.ciclo,
    ...campaign,
  };
}

function hasFunnelConsent(): boolean {
  if (hasLiveMarketingConsent()) return true;
  if (typeof document === "undefined") return false;
  return document.cookie
    .split(";")
    .some((part) => part.trim() === `${LEGISPRO_CONSENT_COOKIE}=granted`);
}

/** Só cobrança paga em BRL. Sem valor inventado e sem moeda trocada. */
export function buildPurchaseParams(
  charge: PaidCharge,
  plan: SignupPlanChoice,
): { eventId: string; params: Record<string, unknown> } | null {
  if (charge.status !== "paid") return null;
  if (charge.currency?.toUpperCase() !== "BRL") return null;
  if (!Number.isFinite(charge.amountCents)) return null;
  const value = charge.amountCents / 100;
  if (!(value > 0)) return null;
  return {
    eventId: charge.id,
    params: {
      value,
      currency: "BRL",
      content_name: plan.plano,
      content_ids: [`erp_juridico:${plan.plano}:${plan.ciclo}`],
      content_type: "product",
    },
  };
}

/** Mesmo valor da compra paga. O id é outro para a Meta não juntar os dois eventos. */
export function buildSubscribeParams(
  charge: PaidCharge,
  plan: SignupPlanChoice,
): { eventId: string; params: Record<string, unknown> } | null {
  const paid = buildPurchaseParams(charge, plan);
  if (!paid) return null;
  return { eventId: `subscribe:${charge.id}`, params: paid.params };
}

function ensureFbq(): void {
  if (typeof window.fbq === "function") return;
  const n = function (...args: unknown[]) {
    const fn = n as unknown as {
      callMethod?: (...a: unknown[]) => void;
      queue: unknown[][];
    };
    if (fn.callMethod) fn.callMethod(...args);
    else fn.queue.push(args);
  } as Fbq & { queue: unknown[][]; loaded: boolean; version: string };
  n.queue = [];
  n.loaded = true;
  n.version = "2.0";
  window.fbq = n;
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(script);
}

function applyBrowserIds(attribution: Record<string, string>): void {
  if (typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  if (attribution.fbp && !document.cookie.includes("_fbp=")) {
    document.cookie = `_fbp=${attribution.fbp}; Path=/; SameSite=Lax${secure}`;
  }
  if (attribution.fbc && !document.cookie.includes("_fbc=")) {
    document.cookie = `_fbc=${attribution.fbc}; Path=/; SameSite=Lax${secure}`;
  }
}

function send(
  eventName: "InitiateCheckout" | "Purchase" | "Subscribe",
  params: Record<string, unknown>,
  eventId: string,
): void {
  if (!hasFunnelConsent() || typeof document === "undefined") return;
  ensureFbq();
  applyBrowserIds(readAttributionFromDocument());
  window.fbq?.("consent", "grant");
  window.fbq?.("trackSingle", LEGISPRO_FUNNEL_PIXEL_ID, eventName, params, {
    eventID: eventId,
  });
}

export function trackLegisproInitiateCheckout(plan: SignupPlanChoice): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (!hasFunnelConsent()) return;
    const key = `${CHECKOUT_PREFIX}${plan.plano}:${plan.ciclo}`;
    const eventId = sessionStorage.getItem(`${key}:id`) ?? crypto.randomUUID();
    sessionStorage.setItem(`${key}:id`, eventId);
    if (!claimOnce(sessionStorage, key)) return;
    send(
      "InitiateCheckout",
      buildInitiateCheckoutParams(plan, readAttributionFromDocument()),
      eventId,
    );
  } catch {
    // Medição não pode derrubar o checkout.
  }
}

export function trackLegisproPurchase(
  charge: PaidCharge,
  plan: SignupPlanChoice,
): void {
  try {
    if (typeof localStorage === "undefined") return;
    const built = buildPurchaseParams(charge, plan);
    if (!built || !hasFunnelConsent()) return;
    if (!claimOnce(localStorage, `${PURCHASE_PREFIX}${charge.id}`)) return;
    send("Purchase", built.params, built.eventId);
  } catch {
    // Medição não pode derrubar o checkout.
  }
}

export function trackLegisproSubscribe(
  charge: PaidCharge,
  plan: SignupPlanChoice,
): void {
  try {
    if (typeof localStorage === "undefined") return;
    const built = buildSubscribeParams(charge, plan);
    if (!built || !hasFunnelConsent()) return;
    if (!claimOnce(localStorage, `${SUBSCRIBE_PREFIX}${charge.id}`)) return;
    send("Subscribe", built.params, built.eventId);
    void fetch("/api/saas/assinaturas/meta-inscricao", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chargeId: charge.id }),
    }).catch(() => undefined);
  } catch {
    // Medição não pode derrubar o checkout.
  }
}
