/**
 * Eventos do checkout do LegisPro no navegador.
 *
 * - InitiateCheckout: dataset da landing (1484249093573500). O snippet do
 *   site não inicia esse pixel; `ensureLandingPixel` faz o `init` uma vez
 *   por página e o evento sai com `trackSingle`.
 * - Subscribe (Feature-061): pixel institucional (`META_PIXEL_ID`), porque
 *   toda cobrança é da LeadForge. Mesmo `event_id` do servidor
 *   (`subscribe:<cobrança>`), para a Meta deduplicar. O servidor é a fonte
 *   principal: o Pix pago com a aba fechada sai pelo webhook.
 * - Purchase não sai no pagamento da assinatura.
 * Sem o aceite de marketing da landing ou da LeadForge, nada é enviado.
 */

import { META_PIXEL_ID } from "@backend/lib/tracking/config";
import { hasLiveMarketingConsent } from "@backend/lib/tracking/cookieConsent";
import { isMetaBrowserTrackingAllowed } from "@backend/lib/tracking/metaEnvironment";
import type { SignupPlanChoice } from "@backend/lib/saas-signup/destination";

export const LEGISPRO_FUNNEL_PIXEL_ID = "1484249093573500";
export const ATTRIBUTION_COOKIE = "lp_meta_attr";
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

/**
 * Subscribe só com cobrança paga em BRL e valor maior que zero. Mesmos
 * campos do servidor (`saasSubscribeCustomData`).
 */
export function buildSubscribeParams(
  charge: PaidCharge,
  plan: SignupPlanChoice,
): { eventId: string; params: Record<string, unknown> } | null {
  if (charge.status !== "paid") return null;
  if (charge.currency?.toUpperCase() !== "BRL") return null;
  if (!Number.isFinite(charge.amountCents)) return null;
  const value = charge.amountCents / 100;
  if (!(value > 0)) return null;
  return {
    eventId: `subscribe:${charge.id}`,
    params: {
      value,
      currency: "BRL",
      content_name: plan.plano,
      content_ids: [`erp_juridico:${plan.plano}:${plan.ciclo}`],
      content_type: "product",
      content_category: "erp_juridico",
    },
  };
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
  pixelId: string,
  eventName: "InitiateCheckout" | "Subscribe" | "StartTrial",
  params: Record<string, unknown>,
  eventId: string,
): void {
  if (!hasFunnelConsent() || typeof document === "undefined") return;
  ensureFbq();
  applyBrowserIds(readAttributionFromDocument());
  window.fbq?.("consent", "grant");
  window.fbq?.("trackSingle", pixelId, eventName, params, {
    eventID: eventId,
  });
}

/**
 * O snippet do site só inicia o pixel institucional com o aceite da LeadForge.
 * Com o aceite vindo só da landing, o Subscribe inicia o pixel aqui, uma vez.
 */
function ensureInstitutionalPixel(): void {
  const w = window as Window & {
    __lfMetaBooted?: boolean;
    __lfMetaSubscribeInit?: boolean;
  };
  if (w.__lfMetaBooted || w.__lfMetaSubscribeInit) return;
  w.__lfMetaSubscribeInit = true;
  window.fbq?.("init", META_PIXEL_ID);
}

/**
 * O snippet do site só inicia o pixel institucional. Sem este `init`, o
 * `trackSingle` do dataset da landing é descartado pelo fbevents.
 */
function ensureLandingPixel(): void {
  const w = window as Window & { __lfMetaLandingInit?: boolean };
  if (w.__lfMetaLandingInit) return;
  w.__lfMetaLandingInit = true;
  window.fbq?.("init", LEGISPRO_FUNNEL_PIXEL_ID);
}

export function trackLegisproInitiateCheckout(plan: SignupPlanChoice): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (!hasFunnelConsent()) return;
    const key = `${CHECKOUT_PREFIX}${plan.plano}:${plan.ciclo}`;
    const eventId = sessionStorage.getItem(`${key}:id`) ?? crypto.randomUUID();
    sessionStorage.setItem(`${key}:id`, eventId);
    if (!claimOnce(sessionStorage, key)) return;
    ensureFbq();
    ensureLandingPixel();
    send(
      LEGISPRO_FUNNEL_PIXEL_ID,
      "InitiateCheckout",
      buildInitiateCheckoutParams(plan, readAttributionFromDocument()),
      eventId,
    );
  } catch {
    // Medição não pode derrubar o checkout.
  }
}

const START_TRIAL_PREFIX = "lf_lp_start_trial_";

/**
 * Feature-074.6: StartTrial sem dado pessoal (sem e-mail, idade, OAB, nome).
 * `ref` é a referência opaca da concessão que o SERVIDOR confirmou.
 */
export function buildStartTrialParams(ref: string): {
  eventId: string;
  params: Record<string, unknown>;
} | null {
  if (!/^[\w-]{8,64}$/.test(ref)) return null;
  return {
    eventId: `start_trial:${ref}`,
    params: {
      content_ids: ["erp_juridico:trial"],
      content_type: "product",
      content_category: "erp_juridico",
    },
  };
}

/**
 * StartTrial no dataset da landing: só depois da concessão confirmada pelo
 * servidor, só com aceite de marketing, uma vez por concessão.
 */
export function trackLegisproStartTrial(ref: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (!isMetaBrowserTrackingAllowed()) return;
    const built = buildStartTrialParams(ref);
    if (!built || !hasFunnelConsent()) return;
    if (!claimOnce(localStorage, `${START_TRIAL_PREFIX}${ref}`)) return;
    ensureFbq();
    ensureLandingPixel();
    send(LEGISPRO_FUNNEL_PIXEL_ID, "StartTrial", built.params, built.eventId);
  } catch {
    // Medição não pode derrubar a tela.
  }
}

/** Subscribe no pixel institucional, uma vez por cobrança, só com aceite. */
export function trackSaasSubscribe(
  charge: PaidCharge,
  plan: SignupPlanChoice,
): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (!isMetaBrowserTrackingAllowed()) return;
    const built = buildSubscribeParams(charge, plan);
    if (!built || !hasFunnelConsent()) return;
    if (!claimOnce(localStorage, `${SUBSCRIBE_PREFIX}${charge.id}`)) return;
    ensureFbq();
    ensureInstitutionalPixel();
    send(META_PIXEL_ID, "Subscribe", built.params, built.eventId);
  } catch {
    // Medição não pode derrubar o checkout.
  }
}
