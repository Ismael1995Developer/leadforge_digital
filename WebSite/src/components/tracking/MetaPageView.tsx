"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { isMetaBrowserTrackingAllowed } from "@backend/lib/tracking/metaEnvironment";
import { hasLiveMarketingConsent } from "@backend/lib/tracking/cookieConsent";

/** Registra PageView nas navegações do App Router sem duplicar o carregamento inicial. */
export function MetaPageView() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const firstRender = useRef(true);
  const pageKey = `${pathname}?${searchParams.toString()}`;

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (
      !isMetaBrowserTrackingAllowed() ||
      !hasLiveMarketingConsent() ||
      typeof window.fbq !== "function"
    ) {
      return;
    }
    window.fbq("track", "PageView");
  }, [pageKey]);

  return null;
}
