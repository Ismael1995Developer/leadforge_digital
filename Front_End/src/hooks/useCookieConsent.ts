"use client";

import { useCallback, useEffect, useState } from "react";
import {
  COOKIE_CONSENT_CHANGE_EVENT,
  COOKIE_CONSENT_NAME,
  COOKIE_CONSENT_VERSION,
  readConsentFromDocumentCookie,
  writeConsentToDocumentCookie,
  type CookieConsentCategories,
  type CookieConsentValue,
} from "@website/features/cookies/lib/cookieConsent";

export type { CookieConsentValue as CookiePreferences };

const DEFAULT_PREFERENCES: CookieConsentValue = {
  necessary: true,
  analytics: false,
  marketing: false,
  functional: false,
  version: COOKIE_CONSENT_VERSION,
  timestamp: "",
};

export function useCookieConsent() {
  const [preferences, setPreferences] =
    useState<CookieConsentValue>(DEFAULT_PREFERENCES);
  const [hasConsent, setHasConsent] = useState(false);

  const sync = useCallback(() => {
    const saved = readConsentFromDocumentCookie();
    setPreferences(saved ?? DEFAULT_PREFERENCES);
    setHasConsent(saved !== null);
  }, []);

  useEffect(() => {
    sync();
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
    return () => window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
  }, [sync]);

  const updatePreferences = (categories: CookieConsentCategories) => {
    const value = writeConsentToDocumentCookie(categories);
    setPreferences(value);
    setHasConsent(true);
  };

  const clearConsent = () => {
    writeConsentToDocumentCookie({
      analytics: false,
      marketing: false,
      functional: false,
    });
    // Expira o cookie (não basta salvar "tudo falso": o visitante volta a
    // ver o banner até decidir de novo).
    if (typeof document !== "undefined") {
      document.cookie = `${COOKIE_CONSENT_NAME}=;expires=Thu, 01 Jan 1970 00:00:00 UTC;path=/;`;
    }
    setPreferences(DEFAULT_PREFERENCES);
    setHasConsent(false);
  };

  const hasAnalyticsConsent = () => preferences.analytics;
  const hasMarketingConsent = () => preferences.marketing;
  const hasFunctionalConsent = () => preferences.functional;

  return {
    preferences,
    hasConsent,
    updatePreferences,
    clearConsent,
    hasAnalyticsConsent,
    hasMarketingConsent,
    hasFunctionalConsent,
  };
}
