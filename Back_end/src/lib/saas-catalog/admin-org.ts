/**
 * Leituras de uma organização SaaS para a equipe da agência — Feature-019.5.
 * Só leitura, só Master (a borda exige). Sem payload cru: o histórico expõe o
 * tipo, a data e o autor; membros expõem nome, e-mail, papel e situação.
 */

import type { PrismaClient } from "@prisma/client";
import { SaasCatalogError } from "./publication";

type Db = PrismaClient;

export interface OrganizationMemberRow {
  name: string;
  email: string;
  /** Papel na organização (`owner` = titular). */
  role: string;
  active: boolean;
  isOwner: boolean;
  joinedAt: string;
}

export interface OrganizationHistoryRow {
  id: string;
  at: string;
  /** Origem do registro: concessão da equipe ou cobrança. */
  source: "grant" | "billing";
  /** Tipo legível; nunca o payload. */
  label: string;
  actorName: string | null;
}

export interface OrganizationHistoryPage {
  items: OrganizationHistoryRow[];
  page: number;
  pageSize: number;
  hasMore: boolean;
}

const HISTORY_PAGE_SIZE = 20;
const OWNER_ROLE = "owner";

const GRANT_LABEL: Record<string, string> = {
  organization_product_bound: "Produto vinculado à organização",
  promotion_granted: "Promoção concedida",
  package_assigned: "Pacote concedido ou encerrado",
  addon_granted: "Complemento concedido",
  free_organization_provisioned: "Plano gratuito provisionado",
};

const BILLING_LABEL: Record<string, string> = {
  subscription_requested: "Assinatura solicitada",
  addon_scheduled: "Complemento agendado",
  addon_schedule_cancelled: "Agendamento de complemento cancelado",
  addon_removal_scheduled: "Remoção de complemento agendada",
  version_transition_applied: "Troca de versão aplicada",
  version_transition_expired: "Troca de versão expirada",
  payment_method_changed: "Forma de pagamento trocada",
  email_sent: "E-mail de cobrança enviado",
  master_refund_requested: "Estorno pedido pelo Master",
};

function billingLabel(type: string): string {
  if (type.startsWith("rejected:")) return "Tentativa recusada";
  return BILLING_LABEL[type] ?? "Evento de cobrança";
}

async function organizationOr404(db: Db, organizationId: string) {
  const org = await db.saasOrganization.findUnique({
    where: { id: organizationId },
    select: { id: true, tenantId: true },
  });
  if (!org) throw new SaasCatalogError("NOT_FOUND", "organização inexistente");
  return org;
}

export async function listOrganizationMembers(
  db: Db,
  organizationId: string,
): Promise<OrganizationMemberRow[]> {
  const org = await organizationOr404(db, organizationId);
  if (!org.tenantId) return [];
  const rows = await db.tenantMembership.findMany({
    where: { tenantId: org.tenantId },
    orderBy: { createdAt: "asc" },
    take: 200,
    select: {
      role: true,
      active: true,
      createdAt: true,
      user: { select: { name: true, email: true } },
    },
  });
  return rows.map((row) => ({
    name: row.user.name,
    email: row.user.email,
    role: row.role,
    active: row.active,
    isOwner: row.role === OWNER_ROLE,
    joinedAt: row.createdAt.toISOString(),
  }));
}

function actorIdOf(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const id = (payload as { actorId?: unknown }).actorId;
  return typeof id === "string" && id.length > 0 ? id : null;
}

/** Concessões e eventos de cobrança, do mais novo ao mais antigo. */
export async function listOrganizationHistory(
  db: Db,
  organizationId: string,
  page = 1,
): Promise<OrganizationHistoryPage> {
  await organizationOr404(db, organizationId);
  const take = page * HISTORY_PAGE_SIZE + 1;

  const [grants, billing] = await Promise.all([
    db.saasGrantEvent.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take,
      select: { id: true, kind: true, createdAt: true, payload: true },
    }),
    db.saasBillingEvent.findMany({
      where: { subscription: { organizationId } },
      orderBy: { createdAt: "desc" },
      take,
      select: { id: true, type: true, createdAt: true, actorUserId: true },
    }),
  ]);

  const merged = [
    ...grants.map((g) => ({
      id: g.id,
      at: g.createdAt,
      source: "grant" as const,
      label: GRANT_LABEL[g.kind] ?? "Registro da organização",
      actorId: actorIdOf(g.payload),
    })),
    ...billing.map((b) => ({
      id: b.id,
      at: b.createdAt,
      source: "billing" as const,
      label: billingLabel(b.type),
      actorId: b.actorUserId,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  const start = (page - 1) * HISTORY_PAGE_SIZE;
  const slice = merged.slice(start, start + HISTORY_PAGE_SIZE);

  const actorIds = [
    ...new Set(slice.flatMap((r) => (r.actorId ? [r.actorId] : []))),
  ];
  const actors = actorIds.length
    ? await db.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(actors.map((a) => [a.id, a.name]));

  return {
    items: slice.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      source: r.source,
      label: r.label,
      actorName: r.actorId ? (nameById.get(r.actorId) ?? null) : null,
    })),
    page,
    pageSize: HISTORY_PAGE_SIZE,
    hasMore: merged.length > start + HISTORY_PAGE_SIZE,
  };
}
