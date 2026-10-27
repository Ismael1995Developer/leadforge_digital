/**
 * Shim de `next/navigation` para Astro (cliente).
 */
import { useCallback, useEffect, useState } from "react";

export function usePathname(): string {
  const [path, setPath] = useState(() =>
    typeof window === "undefined" ? "/" : window.location.pathname,
  );
  useEffect(() => {
    const sync = () => setPath(window.location.pathname);
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  return path;
}

export function useSearchParams(): URLSearchParams {
  const [params, setParams] = useState(
    () =>
      new URLSearchParams(
        typeof window === "undefined" ? "" : window.location.search,
      ),
  );
  useEffect(() => {
    const sync = () => setParams(new URLSearchParams(window.location.search));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  return params;
}

export function useRouter() {
  const push = useCallback((href: string) => {
    window.location.assign(href);
  }, []);
  const replace = useCallback((href: string) => {
    window.location.replace(href);
  }, []);
  const back = useCallback(() => {
    window.history.back();
  }, []);
  const refresh = useCallback(() => {
    window.location.reload();
  }, []);
  const prefetch = useCallback((_href: string) => {}, []);
  return { push, replace, back, refresh, prefetch, pathname: usePathname() };
}

export function redirect(href: string): never {
  if (typeof window !== "undefined") window.location.assign(href);
  throw new Error(`redirect:${href}`);
}

export function notFound(): never {
  throw new Error("notFound");
}
