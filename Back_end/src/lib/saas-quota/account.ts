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
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import type { ResolvedModule } from "@backend/lib/saas-catalog/types";
import { isTenantOwner } from "@backend/lib/tenant/ownership";

import { countTenantSeats } from "./seats";
import { FLOW_PRODUCT_KEY } from "./with-quota";

export type FlowModuleState =
  | "active"
  | "read_only"
  | "unavailable"
  | "planned";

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
  isOwner: boolean;
  promotion: { applies: boolean; endsAt: string | null };
  modules: FlowModuleDTO[];
}

/** Módulos do Flow na ordem da tela. `planned` = fora do escopo do ciclo (D40). */
const MODULES: { key: string; label: string; planned?: boolean }[] = [
  { key: "flow.crm", label: "CRM, equipe e arquivos" },
  { key: "flow.projetos", label: "Tarefas" },
  { key: "flow.analytics", label: "Relatórios", planned: true },
  { key: "flow.whatsapp", label: "WhatsApp", planned: true },
  { key: "flow.automacao", label: "Automações", planned: true },
];

const METRICS: Record<string, { label: string; unit: string | null }> = {
  openDeals: { label: "Negócios abertos", unit: null },
  users: { label: "Membros", unit: null },
  storageMb: { label: "Armazenamento", unit: "MB" },
};

function stateOf(
  m: ResolvedModule | undefined,
  planned: boolean,
): FlowModuleState {
  if (!m) return planned ? "planned" : "unavailable";
  return m.access === "operate" && m.write ? "active" : "read_only";
}

/** `null` quando o tenant não é de uma organização SaaS (a rota recusa). */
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
    isOwner: await isTenantOwner(userId, tenantId),
    promotion: {
      applies: rights.promotionApplies,
      endsAt: grant ? grant.endsAt.toISOString() : null,
    },
    modules: MODULES.map(({ key, label, planned }) => {
      const m = rights.modules.find((x) => x.moduleKey === key);
      const limits: FlowLimitDTO[] = m
        ? Object.entries(m.limits).flatMap(([metric, limit]) => {
            const meta = METRICS[metric];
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
