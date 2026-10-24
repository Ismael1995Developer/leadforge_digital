import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { TASK_TAG_COLORS } from "./constants";
import type { CreateTaskTagInput } from "./validation";
import type { TaskTagDTO } from "./types";

// Fallback só de EXIBIÇÃO pra uma linha antiga sem cor gravada (nunca deveria
// acontecer via createTaskTag, que sempre grava uma) — hash do nome, só pra
// nunca cair em "sem cor" na tela; não é a escolha feita na criação.
function hashColor(name: string): (typeof TASK_TAG_COLORS)[number] {
  let hash = 0;
  for (let i = 0; i < name.length; i++)
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return TASK_TAG_COLORS[hash % TASK_TAG_COLORS.length];
}

function toDTO(row: {
  id: string;
  name: string;
  color: string | null;
}): TaskTagDTO {
  return {
    id: row.id,
    name: row.name,
    color: row.color ?? hashColor(row.name),
  };
}

/** Catálogo de etiquetas do tenant+space ativos — usado pelo seletor
 *  (autocomplete) e pra resolver nome→cor no card do Kanban. */
export async function listTaskTags(): Promise<TaskTagDTO[]> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const rows = await prisma.taskTag.findMany({
    where: { tenantId, space },
    orderBy: { name: "asc" },
    select: { id: true, name: true, color: true },
  });
  return rows.map(toDTO);
}

/**
 * Cria uma etiqueta nova — idempotente por nome (tenantId+space+name): se já
 * existir, devolve a existente sem alterar a cor dela (evita corrida de dois
 * usuários criando "a mesma" etiqueta nova ao mesmo tempo virar erro).
 *
 * Contagem+atribuição de cor roda sob `pg_advisory_xact_lock` por
 * (tenant,space) — mesmo padrão de `acquireProjectPlanLock`
 * (lib/planejamentos/repository.ts): sem o lock, duas criações concorrentes
 * no mesmo espaço podem ler a MESMA contagem e escolher a MESMA cor
 * round-robin (pego em teste de integração com `Promise.all`).
 */
export async function createTaskTag(
  input: CreateTaskTagInput,
): Promise<TaskTagDTO> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();

  const row = await prisma.$transaction(async (tx) => {
    const lockKey = `task-tag-color:${tenantId}:${space}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;

    let color = input.color;
    if (!color) {
      // Round-robin pela contagem atual — não hash do nome: garante que as
      // primeiras `TASK_TAG_COLORS.length` etiquetas criadas neste espaço
      // nunca colidem de cor entre si.
      const count = await tx.taskTag.count({ where: { tenantId, space } });
      color = TASK_TAG_COLORS[count % TASK_TAG_COLORS.length];
    }

    return tx.taskTag.upsert({
      where: { tenantId_space_name: { tenantId, space, name: input.name } },
      create: { tenantId, space, name: input.name, color },
      update: {},
      select: { id: true, name: true, color: true },
    });
  });
  return toDTO(row);
}
