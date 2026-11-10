/**
 * Classificador de identidade e tenancy (Bug-021, etapa I.1).
 *
 * Responde UMA pergunta: "esta identidade é da agência, de um tenant SaaS, ou
 * não é de lugar nenhum?". Não autoriza nada. Ninguém o chama ainda: `requireAuth`,
 * `AuthGuard`, layout, login e middleware seguem como estavam. A etapa I.2 o
 * liga; um teste estrutural garante que, até lá, nenhum arquivo o importa.
 *
 * Por que existe. O isolamento da conta do cadastro classificava "sem tenant"
 * (`draft && nenhum vínculo`), que mede *não provisionada* e não *não agência*.
 * Ao ganhar um tenant próprio a conta deixava de ser bloqueada e alcançava os
 * 69 repositórios de tenant fixo `leadforge`. Aqui a pergunta certa é feita no
 * servidor, com o banco como única autoridade.
 *
 * Autoridade. Nada que o navegador controla entra na decisão: nem o `tenantId`
 * ou o `role` do JWT, nem o cookie `lf_admin_tenant`, nem o espaço. Para sessão
 * lê-se o usuário no banco. Para chave de API o `tenantId` do principal vem da
 * linha da chave (validada em `resolveApiKeyPrincipal`), e mesmo assim o
 * vínculo e o usuário são relidos aqui. Este módulo NÃO autentica: espera um
 * principal produzido por `getRequestPrincipal()` (que valida sessão e chave,
 * inclusive revogação e validade da chave).
 *
 * Falha fechada. Qualquer dúvida é `denied`: usuário inexistente, inativo,
 * não humano em sessão, vínculo revogado, mais de um vínculo ativo, rascunho
 * convivendo com vínculo da agência, erro de banco, configuração inválida.
 *
 * Memoização. Só dentro da requisição (mesmo contexto do Nest). Entre
 * requisições nada é guardado, para uma revogação valer na chamada seguinte.
 * Falha de leitura nunca fica memorizada.
 */

import { activeRequestContext } from "@backend/lib/auth/request-context";
import type { RequestContextSource } from "@backend/lib/auth/request-context";
import { prisma } from "@backend/lib/prisma";
import { DefaultTenantConfigError, getDefaultTenantId } from "./default";

export type AgencyBasis =
  | "master"
  | "agency_membership"
  | "legacy_pre_membership"
  | "api_key_agency";

export type TenantBasis = "single_membership" | "api_key";

export type DeniedReason =
  | "invalid_principal"
  | "unknown_user"
  | "user_inactive"
  | "non_human_session"
  | "too_many_memberships"
  | "multiple_memberships"
  | "draft_with_agency_membership"
  | "membership_revoked"
  | "signup_not_provisioned"
  | "no_membership"
  | "tenant_not_linked"
  | "api_key_user_invalid"
  | "api_key_membership_invalid"
  | "config_error"
  | "lookup_failed";

export type ActorTenancy =
  | { kind: "agency"; tenantId: string; basis: AgencyBasis }
  | { kind: "tenant"; tenantId: string; basis: TenantBasis }
  | { kind: "denied"; reason: DeniedReason };

/**
 * O que o classificador precisa do principal. `RequestPrincipal` serve. Só
 * `id`, `via` e, para chave, `tenantId` são lidos; `role`, `spaces` e o
 * `tenantId` de sessão são ignorados de propósito (claims de JWT não são
 * autoridade).
 */
export interface ActorPrincipal {
  id?: string | null;
  via?: string | null;
  tenantId?: string | null;
}

export interface MembershipFact {
  tenantId: string;
  active: boolean;
  tenantActive: boolean;
  /**
   * O tenant pertence a uma organização SaaS (`SaasOrganization.tenantId`,
   * 017.2). Tenant que não é da agência e não é de organização não é
   * reconhecido: `tenant_not_linked`.
   */
  organizationLinked: boolean;
}

/** Fatos lidos do banco. Nada aqui vem do navegador. */
export interface ActorFacts {
  active: boolean;
  kind: string;
  role: string;
  isMasterAdmin: boolean;
  createdAt: Date;
  hasSignupDraft: boolean;
  memberships: readonly MembershipFact[];
  /** Há mais vínculos do que o limite lido: dado inconsistente, falha fechada. */
  membershipsTruncated: boolean;
}

/**
 * Corte da conta legada. A migration `20260729210000_phase1_channel_foundation`
 * criou vínculo em `leadforge` para TODO usuário então existente. Portanto
 * conta anterior a ela e SEM nenhuma linha de vínculo indica vínculo apagado,
 * não identidade de agência: `createdAt` sozinho NÃO é prova. Por isso a
 * compatibilidade legada vem DESLIGADA (`allowLegacyByCreationDate: false`) e
 * `resolveActorTenancy` nunca a liga. Só a I.2 pode ligá-la, e só depois de a
 * auditoria I.0 listar as contas reais nessa situação e o dono confirmá-las.
 */
export const LEGACY_ACCOUNT_CUTOFF = new Date("2026-07-29T21:00:00.000Z");

/** Papéis que uma conta legada de agência pode ter. */
const LEGACY_ROLES: readonly string[] = ["admin", "colaborador"];

/** Mais vínculos que isto é dado inconsistente, não uma pessoa em muitos tenants. */
export const MAX_MEMBERSHIPS_READ = 20;

function denied(reason: DeniedReason): ActorTenancy {
  return { kind: "denied", reason };
}

/** Mesma definição de `isMasterAdmin()` em `auth-guard.ts`. */
function isMaster(facts: ActorFacts): boolean {
  return facts.active && facts.role === "admin" && facts.isMasterAdmin;
}

/**
 * Decisão pura: fatos → classificação. Sem banco, sem relógio, sem ambiente.
 */
export function classifyActorTenancy(input: {
  principal: ActorPrincipal;
  facts: ActorFacts | null;
  agencyTenantId: string;
  /** Padrão `false`. Ver `LEGACY_ACCOUNT_CUTOFF`. */
  allowLegacyByCreationDate?: boolean;
  legacyCutoff?: Date;
}): ActorTenancy {
  const { principal, facts, agencyTenantId } = input;
  if (!principal?.id || typeof principal.id !== "string") {
    return denied("invalid_principal");
  }
  if (principal.via !== "session" && principal.via !== "api-key") {
    return denied("invalid_principal");
  }
  if (!agencyTenantId) return denied("config_error");
  if (!facts) return denied("unknown_user");
  if (!facts.active) return denied("user_inactive");

  if (principal.via === "api-key")
    return classifyApiKey(principal, facts, agencyTenantId);

  // Sessão: só pessoa. Agente de IA entra por chave, nunca por login.
  if (facts.kind !== "HUMAN") return denied("non_human_session");

  // Master da plataforma: papel e flag relidos no banco (nunca claim/cookie).
  if (isMaster(facts)) {
    return { kind: "agency", tenantId: agencyTenantId, basis: "master" };
  }

  if (facts.membershipsTruncated) return denied("too_many_memberships");

  const live = facts.memberships.filter((m) => m.active && m.tenantActive);
  if (live.length > 1) return denied("multiple_memberships");

  if (live.length === 1) {
    const only = live[0];
    if (only.tenantId === agencyTenantId) {
      // Rascunho de cadastro + vínculo da agência: identidade ambígua.
      if (facts.hasSignupDraft) return denied("draft_with_agency_membership");
      return {
        kind: "agency",
        tenantId: agencyTenantId,
        basis: "agency_membership",
      };
    }
    if (!only.organizationLinked) return denied("tenant_not_linked");
    return {
      kind: "tenant",
      tenantId: only.tenantId,
      basis: "single_membership",
    };
  }

  // Nenhum vínculo vivo.
  if (facts.memberships.length > 0) return denied("membership_revoked");
  if (facts.hasSignupDraft) return denied("signup_not_provisioned");
  const cutoff = input.legacyCutoff ?? LEGACY_ACCOUNT_CUTOFF;
  if (
    input.allowLegacyByCreationDate === true &&
    facts.createdAt.getTime() < cutoff.getTime() &&
    LEGACY_ROLES.includes(facts.role)
  ) {
    return {
      kind: "agency",
      tenantId: agencyTenantId,
      basis: "legacy_pre_membership",
    };
  }
  return denied("no_membership");
}

function classifyApiKey(
  principal: ActorPrincipal,
  facts: ActorFacts,
  agencyTenantId: string,
): ActorTenancy {
  // Agente de IA ativo. Chave nunca representa pessoa nem Master.
  if (facts.kind !== "AI") return denied("api_key_user_invalid");
  const keyTenant = principal.tenantId;
  if (!keyTenant || typeof keyTenant !== "string") {
    return denied("api_key_membership_invalid");
  }
  const link = facts.memberships.find(
    (m) => m.tenantId === keyTenant && m.active && m.tenantActive,
  );
  if (!link) return denied("api_key_membership_invalid");
  if (keyTenant === agencyTenantId) {
    return { kind: "agency", tenantId: keyTenant, basis: "api_key_agency" };
  }
  if (!link.organizationLinked) return denied("tenant_not_linked");
  return { kind: "tenant", tenantId: keyTenant, basis: "api_key" };
}

async function loadActorFacts(userId: string): Promise<ActorFacts | null> {
  const row = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      active: true,
      kind: true,
      role: true,
      isMasterAdmin: true,
      createdAt: true,
      signupDraft: { select: { id: true } },
      tenantMemberships: {
        orderBy: { createdAt: "asc" },
        take: MAX_MEMBERSHIPS_READ + 1,
        select: {
          tenantId: true,
          active: true,
          tenant: {
            select: {
              active: true,
              saasOrganization: { select: { id: true } },
            },
          },
        },
      },
    },
  });
  if (!row) return null;
  return {
    active: row.active,
    kind: row.kind,
    role: row.role,
    isMasterAdmin: row.isMasterAdmin,
    createdAt: row.createdAt,
    hasSignupDraft: row.signupDraft !== null,
    memberships: row.tenantMemberships
      .slice(0, MAX_MEMBERSHIPS_READ)
      .map((m) => ({
        tenantId: m.tenantId,
        active: m.active,
        tenantActive: m.tenant.active,
        organizationLinked: m.tenant.saasOrganization !== null,
      })),
    membershipsTruncated: row.tenantMemberships.length > MAX_MEMBERSHIPS_READ,
  };
}

const porRequisicao = new WeakMap<
  RequestContextSource,
  Map<string, Promise<ActorTenancy>>
>();

async function compute(principal: ActorPrincipal): Promise<ActorTenancy> {
  let agencyTenantId: string;
  try {
    agencyTenantId = getDefaultTenantId();
  } catch (error) {
    if (error instanceof DefaultTenantConfigError)
      return denied("config_error");
    return denied("lookup_failed");
  }
  if (
    !principal?.id ||
    typeof principal.id !== "string" ||
    (principal.via !== "session" && principal.via !== "api-key")
  ) {
    return denied("invalid_principal");
  }
  try {
    const facts = await loadActorFacts(principal.id);
    return classifyActorTenancy({ principal, facts, agencyTenantId });
  } catch {
    // Falha de leitura: nega. O chamador decide como registrar/responder.
    return denied("lookup_failed");
  }
}

/**
 * Classifica o principal da requisição. Nunca lança. Uma consulta ao banco,
 * memorizada só dentro da requisição (contexto do Nest); fora de contexto cada
 * chamada consulta de novo.
 */
export async function resolveActorTenancy(
  principal: ActorPrincipal | null | undefined,
): Promise<ActorTenancy> {
  if (!principal) return denied("invalid_principal");
  const ctx = activeRequestContext();
  if (!ctx) return compute(principal);

  const mapa =
    porRequisicao.get(ctx) ?? new Map<string, Promise<ActorTenancy>>();
  porRequisicao.set(ctx, mapa);
  const chave = `${principal.via ?? ""}|${principal.id ?? ""}|${
    principal.via === "api-key" ? (principal.tenantId ?? "") : ""
  }`;
  const existente = mapa.get(chave);
  if (existente) return existente;

  const pendente = compute(principal).then((resultado) => {
    // Falha de leitura não vira resposta memorizada.
    if (resultado.kind === "denied" && resultado.reason === "lookup_failed") {
      mapa.delete(chave);
    }
    return resultado;
  });
  mapa.set(chave, pendente);
  return pendente;
}
