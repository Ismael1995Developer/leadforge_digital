"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { META_PIXEL_ID } from "@backend/lib/tracking/config";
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
    window.fbq("trackSingle", META_PIXEL_ID, "PageView");
  }, [pageKey]);

  return null;
}
