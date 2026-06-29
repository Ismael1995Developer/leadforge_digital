/**
 * Resolução do espaço ativo no servidor (lê o cookie da requisição).
 * Usado por route handlers, server components e repositórios — todos em
 * escopo de requisição, onde `cookies()` está disponível.
 */

import { cookies } from "next/headers";
import { auth } from "@/auth";
import {
  DEFAULT_SPACE,
  SPACE_COOKIE,
  SPACE_IDS,
  getSpace,
  isSpaceId,
} from "./config";
import type { SpaceConfig, SpaceId } from "./config";

/**
 * Espaços que o usuário logado pode acessar. Admin (ou sessão sem role
 * definido) vê todos; colaborador vê só os espaços atribuídos. Nunca vazio:
 * cai no espaço padrão para não travar o painel.
 */
export async function getAllowedSpaceIds(): Promise<SpaceId[]> {
  const session = await auth();
  const user = session?.user as
    | { role?: string; spaces?: string[] }
    | undefined;
  if (!user) return [DEFAULT_SPACE];
  if (user.role === "admin" || !user.role) return [...SPACE_IDS];

  const allowed = (user.spaces ?? []).filter(isSpaceId) as SpaceId[];
  return allowed.length ? allowed : [DEFAULT_SPACE];
}

/**
 * ID do espaço ativo: o do cookie, desde que permitido; senão o primeiro
 * espaço autorizado (impede um colaborador de forçar um espaço via cookie).
 */
export async function getActiveSpaceId(): Promise<SpaceId> {
  const allowed = await getAllowedSpaceIds();
  const value = (await cookies()).get(SPACE_COOKIE)?.value;
  if (isSpaceId(value) && allowed.includes(value)) return value;
  return allowed[0] ?? DEFAULT_SPACE;
}

/** Config completa do espaço ativo. */
export async function getActiveSpace(): Promise<SpaceConfig> {
  return getSpace(await getActiveSpaceId());
}
