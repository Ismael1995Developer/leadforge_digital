"use client";

import { useEffect } from "react";
import { COOKIE_CONSENT_CHANGE_EVENT } from "@backend/lib/tracking/cookieConsent";
import type { SignupPlanChoice } from "@backend/lib/saas-signup/destination";
import { trackLegisproInitiateCheckout } from "./legispro-funnel";

/** InitiateCheckout do LegisPro, uma vez por aba, só com marketing aceito. */
export function LegisproFunnelPixel({ plan }: { plan: SignupPlanChoice }) {
  useEffect(() => {
    const send = () => trackLegisproInitiateCheckout(plan);
    send();
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, send);
    return () => window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, send);
  }, [plan]);

  return null;
}
