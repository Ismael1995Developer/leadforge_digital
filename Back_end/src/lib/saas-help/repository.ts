/**
 * Base de conhecimento do SaaS (Feature-021.2).
 * Gestão: Master (borda). Leitura do cliente: só artigos publicados e não
 * apagados; o artigo é conteúdo da LeadForge, igual para todas as organizações.
 */

import type { Prisma, PrismaClient, SaasHelpArticle } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api-errors";
import type { ArticleCreate, ArticleUpdate } from "./validation";

type Db = PrismaClient | Prisma.TransactionClient;

export interface AdminHelpArticleDTO {
  id: string;
  title: string;
  category: string;
  body: string;
  published: boolean;
  sortOrder: number;
  updatedAt: string;
}

export interface FlowHelpArticleDTO {
  id: string;
  title: string;
  category: string;
  body: string;
}

const toAdmin = (r: SaasHelpArticle): AdminHelpArticleDTO => ({
  id: r.id,
  title: r.title,
  category: r.category,
  body: r.body,
  published: r.published,
  sortOrder: r.sortOrder,
  updatedAt: r.updatedAt.toISOString(),
});

export async function listHelpArticles(db: Db): Promise<AdminHelpArticleDTO[]> {
  const rows = await db.saasHelpArticle.findMany({
    where: { deletedAt: null },
    orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { title: "asc" }],
    take: 500,
  });
  return rows.map(toAdmin);
}

export async function createHelpArticle(
  db: Db,
  actorId: string,
  input: ArticleCreate,
): Promise<AdminHelpArticleDTO> {
  return toAdmin(
    await db.saasHelpArticle.create({
      data: { ...input, createdById: actorId },
    }),
  );
}

async function liveOr404(db: Db, id: string) {
  const row = await db.saasHelpArticle.findFirst({
    where: { id, deletedAt: null },
  });
  if (!row) throw new NotFoundError("artigo inexistente");
  return row;
}

export async function updateHelpArticle(
  db: Db,
  id: string,
  patch: ArticleUpdate,
): Promise<AdminHelpArticleDTO> {
  await liveOr404(db, id);
  return toAdmin(
    await db.saasHelpArticle.update({ where: { id }, data: patch }),
  );
}

/** Soft delete (regra do projeto). */
export async function deleteHelpArticle(db: Db, id: string): Promise<void> {
  await liveOr404(db, id);
  await db.saasHelpArticle.update({
    where: { id },
    data: { deletedAt: new Date(), published: false },
  });
}

/** Leitura do cliente: publicados, com busca simples por título e texto. */
export async function searchHelpArticles(
  db: Db,
  input: { q?: string; category?: string },
): Promise<{ items: FlowHelpArticleDTO[]; categories: string[] }> {
  const base: Prisma.SaasHelpArticleWhereInput = {
    published: true,
    deletedAt: null,
  };
  const categories = (
    await db.saasHelpArticle.findMany({
      where: base,
      distinct: ["category"],
      select: { category: true },
      orderBy: { category: "asc" },
    })
  ).map((c) => c.category);
  const rows = await db.saasHelpArticle.findMany({
    where: {
      ...base,
      ...(input.category ? { category: input.category } : {}),
      ...(input.q
        ? {
            OR: [
              { title: { contains: input.q, mode: "insensitive" } },
              { body: { contains: input.q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { title: "asc" }],
    take: 100,
    select: { id: true, title: true, category: true, body: true },
  });
  return { items: rows, categories };
}
