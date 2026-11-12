/**
 * Base de conhecimento (Feature-021.2): o cliente só vê publicado e não
 * apagado; a busca acha por título e texto; apagar é soft delete.
 */
import { afterAll, describe, expect, it } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import {
  createHelpArticle,
  deleteHelpArticle,
  searchHelpArticles,
} from "./repository";

const RUN = `aj${Date.now()}`;

afterAll(async () => {
  await prisma.saasHelpArticle.deleteMany({
    where: { category: { startsWith: RUN } },
  });
});

describe("base de conhecimento (021.2)", () => {
  it("rascunho e apagado não chegam ao cliente; busca por título e texto", async () => {
    const cat = `${RUN}-geral`;
    const pub = await createHelpArticle(prisma, "u", {
      title: `Como criar ${RUN}`,
      category: cat,
      body: "passo a passo do funil",
      published: true,
      sortOrder: 0,
    });
    await createHelpArticle(prisma, "u", {
      title: `Rascunho ${RUN}`,
      category: cat,
      body: "ainda não",
      published: false,
      sortOrder: 0,
    });
    const gone = await createHelpArticle(prisma, "u", {
      title: `Apagado ${RUN}`,
      category: cat,
      body: "sumiu",
      published: true,
      sortOrder: 0,
    });
    await deleteHelpArticle(prisma, gone.id);

    const todos = await searchHelpArticles(prisma, { category: cat });
    expect(todos.items.map((i) => i.id)).toEqual([pub.id]);
    expect(todos.categories).toContain(cat);

    const porTexto = await searchHelpArticles(prisma, {
      q: "FUNIL",
      category: cat,
    });
    expect(porTexto.items).toHaveLength(1);
    const nada = await searchHelpArticles(prisma, { q: "zzz-nao-existe" });
    expect(nada.items).toHaveLength(0);

    // Soft delete: a linha continua no banco.
    const linha = await prisma.saasHelpArticle.findUnique({
      where: { id: gone.id },
    });
    expect(linha?.deletedAt).not.toBeNull();
  });
});
