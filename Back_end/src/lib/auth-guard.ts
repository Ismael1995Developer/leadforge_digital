/**
 * Guard de autenticação para route handlers do painel.
 * Lança `UnauthorizedError` (→ 401 via `handleApiError`) quando ninguém se
 * identificou — nem sessão de login, nem chave de API de agente de IA (ver
 * `lib/auth/request-principal.ts`).
 */

import { prisma } from "@backend/lib/prisma";
import { UnauthorizedError, ForbiddenError } from "@backend/lib/api";
import {
  getRequestPrincipal,
  type PrincipalVia,
} from "@backend/lib/auth/request-principal";
import { assertNotSignupAccount } from "@backend/lib/saas-signup/guard";

export interface AuthUser {
  id: string;
  email?: string | null;
  name?: string | null;
  role?: string | null;
  spaces?: string[];
  whatsappSpaces?: string[];
  tenantId?: string;
  /** Como a requisição provou quem é: login no painel ou chave de agente. */
  via?: PrincipalVia;
}

/**
 * Exige alguém identificado — sessão OU chave de API de agente de IA (que
 * entra sempre como colaborador, no tenant e nos espaços dele). Conta a
 * requisição no limite da chave.
 */
export async function requireAuth(): Promise<AuthUser> {
  const user = await getRequestPrincipal({ countUsage: true });
  if (!user?.id) throw new UnauthorizedError();
  return user;
}

/**
 * `requireAuth` + recusa da conta do cadastro (Free) sem vínculo com tenant
 * (Bug-021). Para rota que lê ou grava dado da agência sem passar por
 * `getCurrentTenantId`/`getActiveSpaceId` (que já recusam essa conta): dado
 * sem tenant, recurso global ou integração da agência. Rota que o cliente SaaS
 * usa de verdade (cadastro, 2FA, Hub, assinaturas) continua em `requireAuth`.
 */
export async function requireAgencyAuth(): Promise<AuthUser> {
  const user = await requireAuth();
  await assertNotSignupAccount(user);
  return user;
}

/**
 * Exige login no painel — recusa chave de API. Para o que é da PRÓPRIA
 * conta de uma pessoa (2FA, vínculo pessoal do Telegram): um agente com
 * chave nunca opera isso, mesmo sendo "ele mesmo".
 */
export async function requireSessionAuth(): Promise<AuthUser> {
  const user = await requireAuth();
  if (user.via === "api-key") {
    throw new ForbiddenError("Esta operação exige login no painel.");
  }
  return user;
}

/**
 * Exige sessão de administrador; lança 403 se for colaborador. Chave de API
 * nunca passa — o principal dela já é colaborador; a recusa explícita é
 * defesa em profundidade.
 */
export async function requireAdmin(): Promise<AuthUser> {
  const user = await requireAuth();
  if (user.via === "api-key" || user.role !== "admin") {
    throw new ForbiddenError();
  }
  return user;
}

/**
 * Mesma checagem de `requireMasterAdmin()`, sem lançar — para decidir o que
 * RENDERIZAR (ex.: mostrar o ícone de Observabilidade em Configurações),
 * nunca para proteger dado ou rota (isso continua sendo `requireMasterAdmin()`
 * no backend; esconder um link não é controle de acesso).
 */
export async function isMasterAdmin(userId: string): Promise<boolean> {
  const record = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, active: true, isMasterAdmin: true },
  });
  return Boolean(
    record?.active && record.role === "admin" && record.isMasterAdmin,
  );
}

/**
 * Exige Administrador Master (Fase 7 — observabilidade). NÃO é um terceiro
 * valor de `role` — isso quebraria `requireAdmin()` e qualquer guard que
 * compara `role === "admin"`. É uma flag adicional (`User.isMasterAdmin`),
 * default `false`, que o CRUD de usuários (`lib/usuarios`) nunca expõe —
 * só é ligada por escrita direta no banco.
 *
 * Faz leitura própria do banco (não confia no JWT da sessão, que só é
 * repovoado no login): revogar o privilégio direto no banco vale na
 * próxima chamada, sem esperar o usuário deslogar. Custo de uma query a
 * mais é aceitável — este guard protege só a superfície mais sensível
 * (observabilidade), não é chamado em toda requisição do painel.
 */
export async function requireMasterAdmin(): Promise<AuthUser> {
  const user = await requireAuth();
  if (user.via === "api-key") throw new ForbiddenError();
  const record = await prisma.user.findUnique({
    where: { id: user.id },
    select: {
      role: true,
      active: true,
      isMasterAdmin: true,
      twoFactorEnabled: true,
    },
  });
  const master = Boolean(
    record?.active && record.role === "admin" && record.isMasterAdmin,
  );
  if (!master) throw new ForbiddenError();
  if (!record?.twoFactorEnabled) {
    throw new ForbiddenError(
      "Ative a verificação em duas etapas para continuar.",
    );
  }
  return user;
}
