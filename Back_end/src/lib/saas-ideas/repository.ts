/**
 * Ideias de funcionalidade e votos (Feature-021.5).
 *
 * Cliente (`/flow`): vê as ideias aprovadas (qualquer organização, sem expor
 * quem sugeriu), as próprias pendentes, e vota. A organização e o usuário vêm
 * da SESSÃO. Voto é idempotente (único por pessoa e ideia).
 * Gestão (Master): modera; `LAUNCHED` vira novidade uma única vez.
 */

import { Prisma, type PrismaClient, type SaasIdeaStatus } from "@prisma/client";
import { z } from "zod";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  TooManyRequestsError,
} from "@backend/lib/api-errors";
import { createAnnouncement } from "@backend/lib/saas-announcements/repository";
import { cleanText } from "@backend/lib/saas-help/validation";
import type { AdminIdeaDTO, FlowIdeaDTO } from "./status";

type Db = PrismaClient | Prisma.TransactionClient;

const text = (max: number) =>
  z.string().transform(cleanText).pipe(z.string().min(1).max(max));

export const ideaCreateSchema = z
  .object({ title: text(100), description: text(1000) })
  .strict();

export const ideaModerateSchema = z
  .object({
    status: z.enum(["OPEN", "PLANNED", "IN_PROGRESS", "LAUNCHED", "DECLINED"]),
  })
  .strict();

export const voteSchema = z.object({ voted: z.boolean() }).strict();

/** Estados em que a ideia aparece para todos e recebe voto. */
export const VISIBLE: SaasIdeaStatus[] = [
  "OPEN",
  "PLANNED",
  "IN_PROGRESS",
  "LAUNCHED",
];
const VOTABLE: SaasIdeaStatus[] = ["OPEN", "PLANNED", "IN_PROGRESS"];

const DAY = 86_400_000;

export async function listFlowIdeas(
  db: Db,
  input: { organizationId: string; userId: string },
): Promise<FlowIdeaDTO[]> {
  const rows = await db.saasFeatureIdea.findMany({
    where: {
      OR: [
        { status: { in: VISIBLE } },
        { organizationId: input.organizationId, authorUserId: input.userId },
      ],
    },
    orderBy: [{ createdAt: "desc" }],
    take: 200,
    select: {
      id: true,
      title: true,
      description: true,
      status: true,
      organizationId: true,
      authorUserId: true,
      _count: { select: { votes: true } },
      votes: { where: { userId: input.userId }, select: { id: true } },
    },
  });
  return rows
    .map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      status: r.status,
      votes: r._count.votes,
      voted: r.votes.length > 0,
      mine:
        r.organizationId === input.organizationId &&
        r.authorUserId === input.userId,
    }))
    .sort((a, b) => b.votes - a.votes);
}

/**
 * Até 5 sugestões por pessoa em 24 h. Sem usuário da LeadForge (sugestão que
 * vem do LegisPro pela ponte, Feature-044): até 10 por organização em 24 h.
 */
export async function createIdea(
  db: Db,
  input: {
    organizationId: string;
    userId: string | null;
    data: z.infer<typeof ideaCreateSchema>;
    now?: Date;
  },
): Promise<{ id: string }> {
  const since = new Date((input.now ?? new Date()).getTime() - DAY);
  const recent = await db.saasFeatureIdea.count({
    where: input.userId
      ? { authorUserId: input.userId, createdAt: { gte: since } }
      : {
          organizationId: input.organizationId,
          authorUserId: null,
          createdAt: { gte: since },
        },
  });
  if (recent >= (input.userId ? 5 : 10)) {
    throw new TooManyRequestsError("Limite de sugestões por dia atingido.");
  }
  const row = await db.saasFeatureIdea.create({
    data: {
      organizationId: input.organizationId,
      authorUserId: input.userId,
      title: input.data.title,
      description: input.data.description,
    },
    select: { id: true },
  });
  return row;
}

/** Define o voto da pessoa (idempotente: repetir não muda nem duplica). */
export async function setVote(
  db: Db,
  input: { ideaId: string; userId: string; voted: boolean },
): Promise<{ votes: number; voted: boolean }> {
  const idea = await db.saasFeatureIdea.findFirst({
    where: { id: input.ideaId, status: { in: VISIBLE } },
    select: { id: true, status: true },
  });
  if (!idea) throw new NotFoundError("ideia inexistente");
  if (!VOTABLE.includes(idea.status)) {
    throw new ConflictError("Esta ideia não recebe mais votos.");
  }
  if (input.voted) {
    try {
      await db.saasFeatureVote.create({
        data: { ideaId: idea.id, userId: input.userId },
      });
    } catch (e) {
      if (
        !(
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === "P2002"
        )
      ) {
        throw e;
      }
    }
  } else {
    await db.saasFeatureVote.deleteMany({
      where: { ideaId: idea.id, userId: input.userId },
    });
  }
  const votes = await db.saasFeatureVote.count({ where: { ideaId: idea.id } });
  return { votes, voted: input.voted };
}

export async function listAdminIdeas(db: Db): Promise<AdminIdeaDTO[]> {
  const rows = await db.saasFeatureIdea.findMany({
    orderBy: [{ createdAt: "desc" }],
    take: 300,
    include: {
      organization: { select: { name: true } },
      _count: { select: { votes: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    status: r.status,
    votes: r._count.votes,
    organizationName: r.organization.name,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Modera. `LAUNCHED` cria a novidade uma única vez (marca `announcementId`). */
export async function moderateIdea(
  db: PrismaClient,
  actorId: string,
  id: string,
  status: z.infer<typeof ideaModerateSchema>["status"],
): Promise<AdminIdeaDTO> {
  const idea = await db.saasFeatureIdea.findUnique({ where: { id } });
  if (!idea) throw new NotFoundError("ideia inexistente");
  await db.saasFeatureIdea.update({ where: { id }, data: { status } });

  if (status === "LAUNCHED" && !idea.announcementId) {
    try {
      const news = await createAnnouncement(db, actorId, {
        kind: "NEWS",
        format: "CORNER",
        status: "ACTIVE",
        title: `Novo: ${idea.title}`.slice(0, 80),
        body: idea.description.slice(0, 280),
        linkLabel: null,
        linkUrl: null,
        placements: [],
        packages: [],
        products: [],
        startsAt: null,
        endsAt: null,
        priority: 0,
      });
      // `updateMany` com a guarda evita duas novidades se duas moderações correrem.
      await db.saasFeatureIdea.updateMany({
        where: { id, announcementId: null },
        data: { announcementId: news.id },
      });
    } catch {
      // A moderação já valeu; sem novidade o dono publica à mão.
    }
  }
  const [row] = (await listAdminIdeas(db)).filter((i) => i.id === id);
  if (!row) throw new BadRequestError("ideia inexistente");
  return row;
}
