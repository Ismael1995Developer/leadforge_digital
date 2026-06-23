/**
 * Resolução do espaço ativo no servidor (lê o cookie da requisição).
 * Usado por route handlers, server components e repositórios — todos em
 * escopo de requisição, onde `cookies()` está disponível.
 */

import { cookies } from "next/headers";
import { DEFAULT_SPACE, SPACE_COOKIE, getSpace, isSpaceId } from "./config";
import type { SpaceConfig, SpaceId } from "./config";

/** ID do espaço ativo a partir do cookie (fallback: padrão). */
export async function getActiveSpaceId(): Promise<SpaceId> {
  const store = await cookies();
  const value = store.get(SPACE_COOKIE)?.value;
  return isSpaceId(value) ? value : DEFAULT_SPACE;
}

/** Config completa do espaço ativo. */
export async function getActiveSpace(): Promise<SpaceConfig> {
  return getSpace(await getActiveSpaceId());
}
