"use client";

import { useEffect, useLayoutEffect } from "react";
import { useRouter } from "next/navigation";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  currentTabSpace,
  installTabSpaceFetch,
  readSpaceCookie,
  readTabSpace,
  setTabSpace,
  writeSpaceCookie,
} from "@backend/lib/spaces/tab-space";

/**
 * Mantém esta aba no espaço dela (Bug-009) — ver `lib/spaces/tab-space.ts`.
 *
 * - Instala o envoltório de `fetch` antes dos efeitos que buscam dados.
 * - F5 depois de outra aba trocar o cookie: o HTML veio no espaço do cookie;
 *   a aba devolve o cookie ao espaço dela e recarrega os dados.
 * - Ao voltar o foco, regrava o cookie se outra aba o trocou: link aberto ou
 *   F5 a partir desta aba seguem o espaço dela.
 */
export function TabSpaceSync({
  activeSpace,
  allowedSpaces,
}: {
  activeSpace: SpaceId;
  allowedSpaces: SpaceId[];
}) {
  const router = useRouter();

  useLayoutEffect(() => installTabSpaceFetch(), []);

  useLayoutEffect(() => {
    const stored = readTabSpace();
    const tab = stored && allowedSpaces.includes(stored) ? stored : activeSpace;
    setTabSpace(tab);
    if (tab !== activeSpace) {
      writeSpaceCookie(tab);
      router.refresh();
    }
  }, [activeSpace, allowedSpaces, router]);

  useEffect(() => {
    const reclaim = () => {
      if (document.visibilityState !== "visible") return;
      const tab = currentTabSpace();
      if (tab && readSpaceCookie(document.cookie) !== tab) {
        writeSpaceCookie(tab);
      }
    };
    window.addEventListener("focus", reclaim);
    document.addEventListener("visibilitychange", reclaim);
    return () => {
      window.removeEventListener("focus", reclaim);
      document.removeEventListener("visibilitychange", reclaim);
    };
  }, []);

  return null;
}
