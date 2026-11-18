"use client";

import { usePathname } from "next/navigation";

/**
 * Áreas logadas sem analytics nem banner de cookies (Feature-045.7): o painel
 * interno e a área do cliente SaaS (`/flow`, decisão do dono).
 */
const PRIVATE_PREFIXES = ["/dashboard", "/flow"];

/**
 * Só renderiza os filhos fora do painel: GA, Pixel e Umami (e o banner de
 * consentimento que os governa) eram montados no layout raiz e carregavam
 * também no painel interno — o Umami baixava o script e só deixava de
 * ENVIAR por prefixo. Aqui nem o script entra.
 */
export function PublicOnly({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const isPrivate = PRIVATE_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
  return isPrivate ? null : <>{children}</>;
}
