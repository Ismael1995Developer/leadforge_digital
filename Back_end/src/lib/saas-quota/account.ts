/**
 * Conta do cliente SaaS para a tela `/flow` — Feature-017.6.
 *
 * O que o cliente vê do próprio plano: por módulo, se está ativo, só leitura ou
 * indisponível, e para cada limite o teto e o uso MEDIDO NO SERVIDOR. A tela
 * nunca calcula nem inventa número.
 *
 * Sai daqui só o necessário e nada mais: sem preço (D6), sem id interno
 * (organização, versão de oferta, pacote), sem dado de outro membro e sem os
 * campos técnicos do resolvedor (`sources`, `killedByFlag`).
 */

import { prisma } from "@backend/lib/prisma";
import { countOpenDeals } from "@backend/lib/crm/deals/core";
import { measureStorageMb } from "@backend/lib/arquivos/core";
import { SaasCatalogError } from "@backend/lib/saas-catalog/publication";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import type {
  ResolvedModule,
  SaasPackageCode,
  SaasProductKey,
} from "@backend/lib/saas-catalog/types";
import { isTenantOwner } from "@backend/lib/tenant/ownership";
import { FLOW_METRICS, FLOW_MODULES } from "@backend/lib/saas-catalog/labels";

import { getTeamRole } from "@backend/lib/saas-team/actor";
import { canManageTeam } from "@backend/lib/saas-team/roles";
import { countTenantSeats } from "./seats";
import { FLOW_PRODUCT_KEY } from "./with-quota";

export type FlowModuleState =
  "active" | "read_only" | "unavailable" | "planned";

export interface FlowLimitDTO {
  metric: string;
  label: string;
  unit: string | null;
  limit: number;
  used: number;
}

export interface FlowModuleDTO {
  key: string;
  label: string;
  state: FlowModuleState;
  limits: FlowLimitDTO[];
}

export interface FlowAccountDTO {
  organizationName: string;
  /** Plano atual: `free` (exibido como Basic), `plus` ou `premium`. */
  packageCode: SaasPackageCode;
  isOwner: boolean;
  /** Titular ou administrador: vê e gere a equipe (Feature-021.1). */
  canManageTeam: boolean;
  promotion: { applies: boolean; endsAt: string | null };
  modules: FlowModuleDTO[];
}

function stateOf(
  m: ResolvedModule | undefined,
  planned: boolean,
): FlowModuleState {
  if (!m) return planned ? "planned" : "unavailable";
  return m.access === "operate" && m.write ? "active" : "read_only";
}

/**
 * A organização existe, mas não tem o produto concedido (Bug-050). É um estado
 * esperado (ex.: cliente só do LegisPro), não uma falha: quem mostra a conta do
 * Flow responde com aviso ou 403. Qualquer outro erro do catálogo continua
 * sendo erro.
 */
export function isProductNotGranted(error: unknown): boolean {
  return error instanceof SaasCatalogError && error.code === "NOT_FOUND";
}

export interface OrganizationWithoutFlow {
  organizationName: string;
  hasLegispro: boolean;
  isOwner: boolean;
}

/** O que a tela de aviso do `/flow` precisa quando o Flow não foi concedido. */
export async function loadOrganizationWithoutFlow(
  tenantId: string,
  userId: string,
): Promise<OrganizationWithoutFlow | null> {
  const org = await prisma.saasOrganization.findUnique({
    where: { tenantId },
    select: {
      name: true,
      products: {
        where: { product: { key: "erp_juridico" } },
        select: { id: true },
        take: 1,
      },
    },
  });
  if (!org) return null;
  return {
    organizationName: org.name,
    hasLegispro: org.products.length > 0,
    isOwner: await isTenantOwner(userId, tenantId),
  };
}

/**
 * `null` quando o tenant não é de uma organização SaaS (a rota recusa). Lança
 * quando a organização não tem o Flow: ver `isProductNotGranted`.
 */
export async function loadFlowAccount(
  tenantId: string,
  userId: string,
  now: Date = new Date(),
): Promise<FlowAccountDTO | null> {
  const org = await prisma.saasOrganization.findUnique({
    where: { tenantId },
    select: { id: true, name: true },
  });
  if (!org) return null;

  // Consumo medido no servidor (mesma conta do `withQuota`).
  const space = "marketing";
  const usage = {
    "flow.crm": {
      openDeals: await countOpenDeals(prisma, tenantId, space),
      users: await countTenantSeats(prisma, tenantId, now),
      storageMb: await measureStorageMb(prisma, tenantId),
    },
  };
  const rights = await loadEffectiveRights(
    prisma,
    AuthorizedOrganizationScope.fromLoadedRow(org),
    FLOW_PRODUCT_KEY,
    { now, usage },
  );
  const grant = await prisma.saasPromotionGrant.findFirst({
    where: { organizationId: org.id },
    orderBy: { endsAt: "desc" },
    select: { endsAt: true },
  });

  return {
    organizationName: org.name,
    packageCode: rights.packageCode,
    isOwner: await isTenantOwner(userId, tenantId),
    canManageTeam: await canManageTeamOf(userId, tenantId),
    promotion: {
      applies: rights.promotionApplies,
      endsAt: grant ? grant.endsAt.toISOString() : null,
    },
    modules: FLOW_MODULES.map(({ key, label, planned }) => {
      const m = rights.modules.find((x) => x.moduleKey === key);
      const limits: FlowLimitDTO[] = m
        ? Object.entries(m.limits).flatMap(([metric, limit]) => {
            const meta = FLOW_METRICS[metric];
            // Métrica sem rótulo conhecido não aparece: a tela não inventa nome.
            if (!meta) return [];
            return [
              {
                metric,
                label: meta.label,
                unit: meta.unit,
                limit,
                used: m.used[metric] ?? 0,
              },
            ];
          })
        : [];
      return { key, label, state: stateOf(m, planned === true), limits };
    }),
  };
}

/**
 * Segmento da organização para comunicação (anúncios): pacote efetivo e
 * produto. Só lê; não mede consumo. `null` fora de uma organização SaaS ou
 * quando ela não tem o Flow (Bug-050).
 */
export async function loadFlowSegment(
  tenantId: string,
  now: Date = new Date(),
): Promise<{
  packageCode: SaasPackageCode;
  productKey: SaasProductKey;
} | null> {
  const org = await prisma.saasOrganization.findUnique({
    where: { tenantId },
    select: { id: true },
  });
  if (!org) return null;
  try {
    return await loadProductSegment(org.id, FLOW_PRODUCT_KEY, now);
  } catch (error) {
    if (isProductNotGranted(error)) return null;
    throw error;
  }
}

/**
 * Segmento de uma organização já resolvida pelo servidor num produto: o pacote
 * efetivo DAQUELE produto (Bug-033: o LegisPro usa o plano do LegisPro, não o
 * do Flow). Quem chama garante que a organização tem o produto.
 */
export async function loadProductSegment(
  organizationId: string,
  productKey: SaasProductKey,
  now: Date = new Date(),
): Promise<{ packageCode: SaasPackageCode; productKey: SaasProductKey }> {
  const rights = await loadEffectiveRights(
    prisma,
    AuthorizedOrganizationScope.fromLoadedRow({ id: organizationId }),
    productKey,
    { now },
  );
  return { packageCode: rights.packageCode, productKey };
}

export interface FlowSecurityDTO {
  email: string;
  twoFactorEnabled: boolean;
  /** Só a quantidade; os códigos e seus hashes nunca saem do servidor. */
  backupCodesRemaining: number;
}

/**
 * Segurança da conta de quem está logado (tela de configurações). Vale para o
 * titular e para o membro: não depende do rascunho de cadastro, que o membro
 * criado pelo titular não tem.
 */
export async function loadFlowSecurity(
  userId: string,
): Promise<FlowSecurityDTO | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      twoFactorEnabled: true,
      twoFactorBackupCodes: true,
    },
  });
  if (!user) return null;
  return {
    email: user.email,
    twoFactorEnabled: user.twoFactorEnabled,
    backupCodesRemaining: user.twoFactorBackupCodes.length,
  };
}

async function canManageTeamOf(userId: string, tenantId: string) {
  const role = await getTeamRole(userId, tenantId);
  return role !== null && canManageTeam(role);
}
