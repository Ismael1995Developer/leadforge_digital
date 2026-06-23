"use server";

/**
 * Server action para trocar o espaço de trabalho ativo (grava o cookie).
 * O cliente chama e depois faz `router.refresh()` para re-renderizar o painel.
 */

import { cookies } from "next/headers";
import { DEFAULT_SPACE, SPACE_COOKIE, isSpaceId } from "./config";

const ONE_YEAR = 60 * 60 * 24 * 365;

export async function setActiveSpace(id: string): Promise<void> {
  const space = isSpaceId(id) ? id : DEFAULT_SPACE;
  const store = await cookies();
  store.set(SPACE_COOKIE, space, {
    path: "/",
    maxAge: ONE_YEAR,
    sameSite: "lax",
  });
}
