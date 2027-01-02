/**
 * Guard de autenticação para route handlers do painel.
 * Lança `UnauthorizedError` (→ 401 via `handleApiError`) quando ninguém se
 * identificou — nem sessão de login, nem chave de API de agente de IA (ver
 * `lib/auth/request-principal.ts`).
 */

import { currentFlowSupport } from "@backend/lib/saas-master-access/session";
import { prisma } from "@backend/lib/prisma";
import { UnauthorizedError, ForbiddenError } from "@backend/lib/api";
import {
  getRequestPrincipal,
  type PrincipalVia,
} from "@backend/lib/auth/request-principal";
import {
  assertAgencyActor,
  rejectTenancy,
} from "@backend/lib/saas-signup/guard";
import { SAAS_SPACE } from "@backend/lib/spaces/config";
import { resolveActorTenancy } from "@backend/lib/tenant/actor-tenancy";
import {
  runInTenantScope,
  type TenantScope,
} from "@backend/lib/tenant/scope-store";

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
  /** Id da chave usada, para a trilha (ver `RequestPrincipal`). */
  apiKeyId?: string;
}

/**
 * Só identidade: sessão OU chave de API de agente de IA (que entra sempre como
 * colaborador, no tenant e nos espaços dele). Conta a requisição no limite da
 * chave. NÃO diz a que a conta pertence: use-o apenas nas rotas da PRÓPRIA
 * conta (cadastro, 2FA, Hub, assinaturas, trust-device). Rota que lê ou grava
 * dado da agência usa `requireAuth`.
 */
export async function requireAccountAuth(): Promise<AuthUser> {
  const user = await getRequestPrincipal({ countUsage: true });
  if (!user?.id) throw new UnauthorizedError();
  return user;
}

/**
 * Exige identidade da AGÊNCIA (Bug-021, I.2): `requireAccountAuth` + o
 * classificador de tenancy lido no banco. Conta do cadastro, conta com tenant
 * SaaS próprio, vínculo revogado ou ambíguo recebem 403. É o padrão de toda
 * rota atual, que usa dado da agência direta ou indiretamente.
 */
export async function requireAuth(): Promise<AuthUser> {
  const user = await requireAccountAuth();
  await assertAgencyActor(user);
  return user;
}

/** Resultado de `requireTenantAuth`: agência como sempre, ou tenant SaaS. */
export type TenantAuth =
  | { kind: "agency"; user: AuthUser }
  | {
      kind: "tenant";
      user: AuthUser;
      scope: TenantScope;
      /** Master em modo suporte (Feature-030): somente leitura. */
      support?: true;
    };

export const SAAS_API_KEY_BLOCKED_MESSAGE =
  "Chave de API não opera conta SaaS.";

/**
 * Guard das rotas LIBERADAS a tenant SaaS (Bug-021, I.3). Só uma rota marcada
 * o usa: `@TenantScoped()` no Nest (o `AuthGuard` chama) ou `withTenantScope`
 * no Next. Rota sem marca segue em `requireAuth`, que nega tenant.
 *
 * - `agency`: passa como hoje; a marca é indiferente para a agência.
 * - `tenant` por SESSÃO: passa com o escopo do classificador (tenant lido no
 *   banco, nunca do JWT, cookie, header ou corpo) e `SAAS_SPACE` (D37).
 * - `tenant` por chave de API: 403 (T4; a 017.3 recusa agente em tenant SaaS).
 * - `denied`: 403; falha de leitura ou de configuração, 500.
 *
 * Não concede nada além disso: `requireAuth`, `requireAdmin` e
 * `requireMasterAdmin` continuam negando tenant, mesmo dentro da rota marcada.
 */
export async function requireTenantAuth(): Promise<TenantAuth> {
  const user = await requireAccountAuth();
  const tenancy = await resolveActorTenancy(user);
  if (tenancy.kind === "agency") {
    // Feature-030: Master com sessão de suporte VÁLIDA (cookie assinado,
    // linha no banco, Master com 2FA) lê o tenant que escolheu. A escrita é
    // recusada antes, no middleware, enquanto o cookie existir.
    if (user.via === "session") {
      const support = await currentFlowSupport(user.id);
      if (support) {
        return {
          kind: "tenant",
          user,
          scope: {
            userId: user.id,
            tenantId: support.tenantId,
            space: SAAS_SPACE,
          },
          support: true,
        };
      }
    }
    return { kind: "agency", user };
  }
  if (tenancy.kind === "tenant") {
    if (user.via !== "session") {
      throw new ForbiddenError(SAAS_API_KEY_BLOCKED_MESSAGE);
    }
    return {
      kind: "tenant",
      user,
      scope: { userId: user.id, tenantId: tenancy.tenantId, space: SAAS_SPACE },
    };
  }
  rejectTenancy(tenancy);
}

/**
 * Rota Next liberada a tenant SaaS: autentica com `requireTenantAuth` e, para
 * tenant, roda o handler dentro do escopo (tenant e espaço do classificador).
 * Marca de opt-in versionada em `Back_end/infra/rotas-tenant-scoped.txt`; a
 * trava `test/tenant-scope.arch.test.ts` confere a lista e o que a rota
 * alcança.
 */
export async function withTenantScope<T>(
  fn: (auth: TenantAuth) => Promise<T>,
): Promise<T> {
  const auth = await requireTenantAuth();
  if (auth.kind === "tenant") {
    return runInTenantScope(auth.scope, () => fn(auth));
  }
  return fn(auth);
}

/** Mesmo que `requireAuth`; nome mantido por clareza nas rotas sem tenant. */
export async function requireAgencyAuth(): Promise<AuthUser> {
  return requireAuth();
}

/**
 * Exige login no painel — recusa chave de API — e só identidade (conta
 * própria: 2FA, cadastro). Para o que liga algo da agência use
 * `requireAgencySessionAuth`.
 */
export async function requireSessionAuth(): Promise<AuthUser> {
  const user = await requireAccountAuth();
  if (user.via === "api-key") {
    throw new ForbiddenError("Esta operação exige login no painel.");
  }
  return user;
}

/**
 * Sessão (nunca chave) E agência. Para o vínculo pessoal do Telegram, que liga
 * notificações da agência.
 */
export async function requireAgencySessionAuth(): Promise<AuthUser> {
  const user = await requireSessionAuth();
  await assertAgencyActor(user);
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
