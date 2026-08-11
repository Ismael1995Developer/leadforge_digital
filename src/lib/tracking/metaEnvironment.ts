const META_PRODUCTION_HOSTS = new Set([
  "leadforgedigital.com.br",
  "www.leadforgedigital.com.br",
]);

export function isAllowedMetaHostname(hostname: string | null | undefined) {
  return META_PRODUCTION_HOSTS.has((hostname ?? "").trim().toLowerCase());
}

export function isMetaBrowserTrackingAllowed(): boolean {
  return (
    typeof window !== "undefined" &&
    isAllowedMetaHostname(window.location.hostname)
  );
}

export function isMetaServerTrackingAllowed(requestUrl: string): boolean {
  if (process.env.NODE_ENV !== "production") return false;

  try {
    return isAllowedMetaHostname(new URL(requestUrl).hostname);
  } catch {
    return false;
  }
}

export function canonicalMetaSourceUrl(
  candidate: string | null | undefined,
  fallbackPath = "/",
): string {
  try {
    const url = new URL(candidate ?? "");
    if (url.protocol === "https:" && isAllowedMetaHostname(url.hostname)) {
      return url.toString();
    }
  } catch {
    // Usa o fallback canônico abaixo.
  }

  return new URL(fallbackPath, "https://leadforgedigital.com.br").toString();
}
