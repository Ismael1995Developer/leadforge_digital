/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em tarefas/repository.crud.integration.test.ts.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- tarefas/tags/repository.integration
 */
import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { listTaskTags, createTaskTag } from "./repository";
import { TASK_TAG_COLORS } from "./constants";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";
const OTHER_SPACE: SpaceId = "marketing";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const createdTagIds: string[] = [];

afterEach(async () => {
  const ids = createdTagIds.splice(0);
  if (ids.length)
    await prisma.taskTag.deleteMany({ where: { id: { in: ids } } });
});

describe("tarefas/tags/repository", () => {
  it("createTaskTag cria com cor da allowlist quando nenhuma é informada", async () => {
    const tag = await createTaskTag({ name: `Tag-${randomUUID()}` });
    createdTagIds.push(tag.id);
    expect(TASK_TAG_COLORS as readonly string[]).toContain(tag.color);
  });

  it("createTaskTag é idempotente por nome (tenantId+space+name) — não duplica nem erra", async () => {
    const name = `Duplicada-${randomUUID()}`;
    const first = await createTaskTag({ name });
    createdTagIds.push(first.id);
    const second = await createTaskTag({ name });

    expect(second.id).toBe(first.id);
    expect(second.color).toBe(first.color);

    const rows = await prisma.taskTag.findMany({
      where: { tenantId: TENANT_ID, space: SPACE, name },
    });
    expect(rows).toHaveLength(1);
  });

  it("etiquetas criadas em sequência recebem cores distintas (round-robin, não hash por nome)", async () => {
    const names = Array.from({ length: 3 }, () => `Seq-${randomUUID()}`);
    const tags = await Promise.all(
      names.map(async (name) => {
        const t = await createTaskTag({ name });
        createdTagIds.push(t.id);
        return t;
      }),
    );
    const colors = tags.map((t) => t.color);
    expect(new Set(colors).size).toBe(colors.length);
  });

  it("respeita a cor explícita quando informada", async () => {
    const tag = await createTaskTag({
      name: `ComCor-${randomUUID()}`,
      color: TASK_TAG_COLORS[3],
    });
    createdTagIds.push(tag.id);
    expect(tag.color).toBe(TASK_TAG_COLORS[3]);
  });

  it("listTaskTags só devolve etiquetas do tenant+space ativos", async () => {
    const nameHere = `Aqui-${randomUUID()}`;
    const tagHere = await createTaskTag({ name: nameHere });
    createdTagIds.push(tagHere.id);

    // Etiqueta gravada direto no OUTRO space — não deve aparecer na listagem.
    const other = await prisma.taskTag.create({
      data: {
        tenantId: TENANT_ID,
        space: OTHER_SPACE,
        name: `Outro-${randomUUID()}`,
        color: TASK_TAG_COLORS[0],
      },
    });
    createdTagIds.push(other.id);

    const list = await listTaskTags();
    expect(list.some((t) => t.id === tagHere.id)).toBe(true);
    expect(list.some((t) => t.id === other.id)).toBe(false);
  });
});
