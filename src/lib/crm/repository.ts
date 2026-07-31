/**
 * Repositório do CRM — board por estágio, CRUD, soft delete e reordenação (DnD).
 * Escopado pelo espaço ativo.
 */

import { prisma } from "@/lib/prisma";
import type { Deal, Prisma } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type { SpaceId } from "@/lib/spaces/config";
import { extractNeedsFromOnboarding, type NeedSignal } from "./necessidades";
import {
  recommend,
  type RecommendableItem,
  type RecommendationResult,
} from "@/lib/precifica/recomendacao";
import {
  DEAL_STAGES,
  type DealBoard,
  type DealDTO,
  type DealListFilters,
} from "./types";
import type { DealCreateInput, DealUpdateInput } from "./validation";
import { cancelProposalFollowUps } from "@/lib/comercial/follow-up";
import { getCurrentTenantId } from "@/lib/tenant/context";

type DealWithClient = Deal & { client?: { companyName: string } | null };

function dec(d: Prisma.Decimal | null): number | null {
  return d == null ? null : Number(d);
}

function toNeedsProfile(json: Prisma.JsonValue | null): NeedSignal[] | null {
  return Array.isArray(json) ? (json as unknown as NeedSignal[]) : null;
}

export function toDealDTO(d: DealWithClient): DealDTO {
  return {
    ...d,
    estimatedValue: dec(d.estimatedValue),
    budgetMonthly: dec(d.budgetMonthly),
    needsProfile: toNeedsProfile(d.needsProfile),
    nextActionAt: d.nextActionAt ? d.nextActionAt.toISOString() : null,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    deletedAt: d.deletedAt ? d.deletedAt.toISOString() : null,
    clientName: d.client?.companyName ?? null,
  };
}

function toPrismaData(input: DealCreateInput | DealUpdateInput) {
  const { nextActionAt, ...rest } = input;
  return {
    ...rest,
    ...(nextActionAt !== undefined
      ? { nextActionAt: nextActionAt ? new Date(nextActionAt) : null }
      : {}),
  };
}

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.DealInclude;

export async function getBoard(
  filters: DealListFilters = {},
): Promise<DealBoard> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const where: Prisma.DealWhereInput = {
    tenantId,
    space,
    deletedAt: null,
  };
  if (filters.clientId) where.clientId = filters.clientId;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { source: { contains: q, mode: "insensitive" } },
      { interest: { contains: q, mode: "insensitive" } },
    ];
  }

  const rows = await prisma.deal.findMany({
    where,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: includeClient,
  });

  const board = Object.fromEntries(
    DEAL_STAGES.map((s) => [s, [] as DealDTO[]]),
  ) as DealBoard;
  for (const row of rows) board[row.stage].push(toDealDTO(row));
  return board;
}

export async function getDeal(
  id: string,
  spaceOverride?: SpaceId,
): Promise<DealDTO | null> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();
  const d = await prisma.deal.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    include: includeClient,
  });
  return d ? toDealDTO(d) : null;
}

export async function createDeal(
  input: DealCreateInput,
  userId?: string,
  spaceOverride?: SpaceId,
): Promise<DealDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();
  const stage = input.stage ?? "NEW_LEAD";
  const count = await prisma.deal.count({
    where: { tenantId, space, stage, deletedAt: null },
  });
  const d = await prisma.deal.create({
    data: {
      ...(toPrismaData(input) as Prisma.DealUncheckedCreateInput),
      tenantId,
      space,
      stage,
      position: count,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  return toDealDTO(d);
}

export async function updateDeal(
  id: string,
  input: DealUpdateInput,
): Promise<DealDTO> {
  const existing = await getDeal(id);
  if (!existing) throw new NotFoundError("Negócio não encontrado");
  const d = await prisma.deal.update({
    where: { id },
    data: toPrismaData(input) as Prisma.DealUncheckedUpdateInput,
    include: includeClient,
  });
  if (existing.stage !== d.stage && (d.stage === "WON" || d.stage === "LOST")) {
    await cancelProposalFollowUps({
      dealId: d.id,
      reason: d.stage === "LOST" ? "negócio perdido" : "negócio ganho",
    });
  }
  return toDealDTO(d);
}

/** Move o negócio para `stage` no índice `position` e renumera a coluna. */
export async function moveDeal(
  id: string,
  stage: DealDTO["stage"],
  position: number,
): Promise<void> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const moved = await prisma.deal.findFirst({
    where: { id, tenantId, space, deletedAt: null },
  });
  if (!moved) throw new NotFoundError("Negócio não encontrado");

  const others = await prisma.deal.findMany({
    where: { tenantId, space, stage, deletedAt: null, NOT: { id } },
    orderBy: { position: "asc" },
    select: { id: true },
  });

  const ordered = others.map((o) => o.id);
  const idx = Math.min(Math.max(0, position), ordered.length);
  ordered.splice(idx, 0, id);

  await prisma.$transaction([
    prisma.deal.update({ where: { id }, data: { stage } }),
    ...ordered.map((dealId, i) =>
      prisma.deal.update({ where: { id: dealId }, data: { position: i } }),
    ),
  ]);
  if (stage === "WON" || stage === "LOST") {
    await cancelProposalFollowUps({
      dealId: id,
      reason: stage === "LOST" ? "negócio perdido" : "negócio ganho",
    });
  }
}

/**
 * Move o negócio para o estágio "Fechado" (WON) ao final da coluna, renumerando
 * as posições — mesmo cuidado do `moveDeal`, mas derivando o espaço do próprio
 * negócio (não do cookie da requisição), pra poder rodar também no aceite
 * público da proposta (sem sessão). No-op se já estiver em WON.
 */
export async function markDealWon(dealId: string): Promise<void> {
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, deletedAt: null },
    select: { id: true, tenantId: true, space: true, stage: true },
  });
  if (!deal || deal.stage === "WON") return;

  const wonColumn = await prisma.deal.findMany({
    where: {
      tenantId: deal.tenantId,
      space: deal.space,
      stage: "WON",
      deletedAt: null,
      NOT: { id: dealId },
    },
    orderBy: { position: "asc" },
    select: { id: true },
  });

  const ordered = [...wonColumn.map((d) => d.id), dealId];
  await prisma.$transaction([
    prisma.deal.update({ where: { id: dealId }, data: { stage: "WON" } }),
    ...ordered.map((id, i) =>
      prisma.deal.update({ where: { id }, data: { position: i } }),
    ),
  ]);
  await cancelProposalFollowUps({
    dealId,
    reason: "negócio ganho",
  });
}

export async function softDeleteDeal(id: string): Promise<void> {
  const existing = await getDeal(id);
  if (!existing) throw new NotFoundError("Negócio não encontrado");
  await prisma.deal.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ------------------------------ Fase 6: necessidades + recomendação (§12) ------------------------------

/**
 * Extrai as necessidades (áreas técnicas + orçamento) da submissão de
 * onboarding vinculada ao negócio e persiste no Deal. `budgetMonthly` só é
 * preenchido automaticamente se ainda não houver valor manual — não
 * sobrescreve uma edição já feita pelo comercial. Regenerável a qualquer
 * momento (chamado de novo apaga o needsProfile anterior).
 */
export async function extractAndSaveNeeds(dealId: string): Promise<DealDTO> {
  const existing = await getDeal(dealId);
  if (!existing) throw new NotFoundError("Negócio não encontrado");

  const submission = await prisma.onboardingSubmission.findFirst({
    where: { dealId },
    select: { answers: true },
  });
  if (!submission) {
    throw new NotFoundError(
      "Nenhum diagnóstico de onboarding vinculado a este negócio",
    );
  }

  const result = extractNeedsFromOnboarding(
    submission.answers as Record<string, string | string[]>,
  );
  const d = await prisma.deal.update({
    where: { id: dealId },
    data: {
      needsProfile: result.signals as unknown as Prisma.InputJsonValue,
      ...(existing.budgetMonthly == null && result.budgetMonthly != null
        ? { budgetMonthly: result.budgetMonthly }
        : {}),
    },
    include: includeClient,
  });
  return toDealDTO(d);
}

/** Serviço/combo do catálogo resolvido para a recomendação, com o nome exibível. */
export interface DealRecommendation extends RecommendationResult {
  technicalAreaIds: string[];
  signals: NeedSignal[];
  budgetMonthly: number | null;
}

/** Lê o needsProfile já salvo no Deal e recomenda serviços/combos do catálogo por regras. */
export async function getDealRecommendation(
  dealId: string,
  spaceOverride?: SpaceId,
): Promise<DealRecommendation> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();
  const deal = await getDeal(dealId, spaceOverride);
  if (!deal) throw new NotFoundError("Negócio não encontrado");

  const technicalAreaIds = (deal.needsProfile ?? []).map((s) => s.areaId);
  const uniqueAreaIds = [...new Set(technicalAreaIds)];

  const [services, combos] = await Promise.all([
    prisma.service.findMany({
      where: {
        tenantId,
        space,
        active: true,
        deletedAt: null,
        technicalAreaId: { not: null },
      },
      select: {
        id: true,
        name: true,
        technicalAreaId: true,
        minPrice: true,
        idealPrice: true,
      },
    }),
    prisma.combo.findMany({
      where: {
        tenantId,
        space,
        status: "ACTIVE",
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        minPrice: true,
        idealPrice: true,
        services: {
          select: { service: { select: { technicalAreaId: true } } },
        },
      },
    }),
  ]);

  const items: RecommendableItem[] = [
    ...services.map((s) => ({
      id: s.id,
      name: s.name,
      kind: "service" as const,
      technicalAreaIds: s.technicalAreaId ? [s.technicalAreaId] : [],
      idealPrice: dec(s.idealPrice),
      minPrice: dec(s.minPrice),
    })),
    ...combos.map((c) => ({
      id: c.id,
      name: c.name,
      kind: "combo" as const,
      technicalAreaIds: [
        ...new Set(
          c.services
            .map((cs) => cs.service.technicalAreaId)
            .filter((a): a is string => a != null),
        ),
      ],
      idealPrice: dec(c.idealPrice),
      minPrice: dec(c.minPrice),
    })),
  ];

  const result = recommend(items, uniqueAreaIds, deal.budgetMonthly);
  return {
    ...result,
    technicalAreaIds: uniqueAreaIds,
    signals: deal.needsProfile ?? [],
    budgetMonthly: deal.budgetMonthly,
  };
}
