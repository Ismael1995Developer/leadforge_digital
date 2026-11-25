import {
  isMasterAdmin,
  requireMasterAdmin as requireMasterAdminSession,
} from "@backend/lib/auth-guard";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { redirect } from "next/navigation";
import { auth } from "@/auth";

/**
 * Bug-041: sessão vencida ou revogada com a aba aberta. O middleware ainda
 * deixa passar (JWT válido) e o layout do painel já manda ao login, mas os
 * layouts e a página rodam em paralelo: o `UnauthorizedError` daqui virava
 * `request-error` no log técnico. Numa página, "sem sessão" é ir ao login.
 */
async function requireMasterAdminOrLogin(): Promise<void> {
  try {
    await requireMasterAdminSession();
  } catch (error) {
    if (error instanceof UnauthorizedError) redirect("/login");
    throw error;
  }
}

/**
 * A página nova não importa `@backend/lib/auth-guard`: o teste de arquitetura
 * não deixa essa lista crescer. Quem renderiza a consulta continua passando
 * pela mesma leitura de `User.isMasterAdmin` antes de qualquer HTML.
 */
export async function requireMasterAdmin(): Promise<void> {
  await requireMasterAdminOrLogin();
}

export type MasterAccess = "ok" | "sem-master" | "sem-2fa";

/**
 * Mesma autoridade de `requireMasterAdmin()` (Master ativo, admin e 2FA), sem
 * lançar, para a página decidir o que MOSTRAR: voltar ao painel (não é
 * Master) ou explicar o 2FA (é Master, falta o 2FA). Não protege dado: as
 * APIs exigem o guard de novo.
 */
export async function resolveMasterAccess(): Promise<MasterAccess> {
  try {
    await requireMasterAdminOrLogin();
    return "ok";
  } catch (error) {
    if (!(error instanceof ForbiddenError)) throw error;
    const session = await auth();
    const id = (session?.user as { id?: string } | undefined)?.id;
    return id && (await isMasterAdmin(id)) ? "sem-2fa" : "sem-master";
  }
}

export type SaasAdminAccess = MasterAccess | "sem-espaco";

/**
 * Acesso à Gestão SaaS (Feature-019): Master com 2FA, no espaço da agência
 * (`showSaasAdmin`). O espaço é resolvido aqui porque `spaces/server` toca
 * cookie e sessão e não entra em página (teste de arquitetura).
 */
export async function resolveSaasAdminAccess(): Promise<SaasAdminAccess> {
  const master = await resolveMasterAccess();
  if (master === "sem-master") return master;
  const space = await getActiveSpace();
  return space.showSaasAdmin ? master : "sem-espaco";
}
