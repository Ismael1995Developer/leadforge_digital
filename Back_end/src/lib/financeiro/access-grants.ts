/**
 * Acesso DELEGADO ao Financeiro — concessão por usuário (pessoa ou agente de
 * IA), por espaço. Decisão do proprietário, 2026-10-08.
 *
 * Resolve dois casos que o papel sozinho não resolvia:
 * - a conta que cuida do financeiro no dia a dia (ex.: a do agente no
 *   navegador) precisa ver e cancelar pró-labore sem virar dona da conta;
 * - a chave de API de um agente lê e lança no Financeiro, mas só onde e no
 *   que foi liberado — nunca por herdar papel.
 *
 * Regras:
 * - Só o dono da conta (ou Master) concede e revoga (`requireOwnerScope` na
 *   rota). Concessão e revogação vão para a trilha (`PERMISSION_CHANGED`).
 * - Por espaço, e só num espaço que o usuário já tem: liberar o espaço
 *   continua sendo do cadastro do usuário.
 * - WRITE inclui ler; SENSITIVE só vale junto de READ ou WRITE.
 * - DELETE (Feature-081) é só para agente de IA e exige READ. WRITE não a
 *   inclui: quem lança não passa a excluir.
 * - Revogar é definitivo: a linha fica com `revokedAt` (histórico). Uma ativa
 *   por (tenant, usuário, espaço, capacidade) — índice parcial no banco.
 *
 * Quem TRADUZ a concessão em permissão é `./authz.ts` (`requireFinance`).
 */

import type { FinanceGrantCapability, Prisma } from "@prisma/client";
import { BadRequestError, ConflictError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { recordActivity } from "@backend/lib/auditoria/repository";
import {
  COMPANY_HUB_SPACE,
  getSpace,
  isSpaceId,
  SPACE_IDS,
  type SpaceId,
} from "@backend/lib/spaces/config";
import {
  loadTenantMember,
  type UserScope,
} from "@backend/lib/usuarios/tenant-scope";

export type { FinanceGrantCapability };

export const FINANCE_GRANT_CAPABILITIES: FinanceGrantCapability[] = [
  "READ",
  "WRITE",
  "SENSITIVE",
  "CONSOLIDATED",
  "DELETE",
];

export const FINANCE_GRANT_LABELS: Record<FinanceGrantCapability, string> = {
  READ: "Ver lançamentos",
  WRITE: "Lançar, pagar e cancelar",
  SENSITIVE: "Salários, pró-labore e distribuição de lucro",
  CONSOLIDATED: "Visão consolidada da empresa",
  DELETE: "Excluir lançamento cancelado e sem pagamento",
};

/** Espaços onde faz sentido conceder: os que têm o módulo Financeiro. */
export function financeSpaces(): SpaceId[] {
  return SPACE_IDS.filter((id) => getSpace(id).showFinance);
}

/**
 * Normaliza o conjunto pedido: WRITE leva READ junto; SENSITIVE sem leitura
 * não serve para nada (não há tela sem ler) e é recusado em vez de
 * silenciosamente promovido. Devolve ordenado, sem repetição.
 */
export function normalizeFinanceGrants(
  caps: FinanceGrantCapability[],
): FinanceGrantCapability[] {
  const set = new Set(caps);
  if (set.has("WRITE")) set.add("READ");
  if (set.has("SENSITIVE") && !set.has("READ")) {
    throw new BadRequestError(
      "Salários e distribuição de lucro exigem também ver os lançamentos do espaço.",
    );
  }
  if (set.has("DELETE") && !set.has("READ")) {
    throw new BadRequestError(
      "Excluir lançamento cancelado exige também ver os lançamentos do espaço.",
    );
  }
  return FINANCE_GRANT_CAPABILITIES.filter((c) => set.has(c));
}

/**
 * `DELETE` (Feature-081) existe só para a chave do agente. Pessoa exclui pelo
 * papel (dono, Master ou administrador logado), como sempre: conceder a ela
 * não teria efeito, então é recusado em vez de gravado à toa.
 */
export function assertDeleteGrantAllowed(
  user: { kind: string },
  desired: FinanceGrantCapability[],
): void {
  if (!desired.includes("DELETE") || user.kind === "AI") return;
  throw new BadRequestError(
    "Excluir lançamento por concessão é só para agentes de IA. Pessoas excluem sendo responsáveis pela conta ou administradoras.",
  );
}

/**
 * `CONSOLIDATED` (Feature-005, decisão do dono em 2026-10-29) é a porta de
 * agente para os totais somados dos espaços da empresa. Pessoa nenhuma
 * recebe por concessão — humano só vê a consolidação sendo dono ou Master —
 * e ela vive num lugar só, o espaço hub. Não depende de READ: ver os totais
 * não abre as listas de lançamentos de espaço algum.
 */
export function assertConsolidatedGrantAllowed(
  user: { kind: string; name: string },
  space: string,
  desired: FinanceGrantCapability[],
): void {
  if (!desired.includes("CONSOLIDATED")) return;
  if (space !== COMPANY_HUB_SPACE) {
    throw new BadRequestError(
      `A visão consolidada é concedida só no espaço ${getSpace(COMPANY_HUB_SPACE).name}.`,
    );
  }
  if (user.kind !== "AI") {
    throw new BadRequestError(
      `A visão consolidada é só para agentes de IA — pessoas a veem sendo responsáveis pela conta.`,
    );
  }
}

/** O agente tem a visão consolidada ativa neste tenant? */
export async function hasConsolidatedGrant(
  tenantId: string,
  userId: string,
): Promise<boolean> {
  const grants = await activeFinanceGrants(tenantId, userId, COMPANY_HUB_SPACE);
  return grants.has("CONSOLIDATED");
}

/** Capacidades ATIVAS do usuário naquele tenant e espaço. */
export async function activeFinanceGrants(
  tenantId: string,
  userId: string,
  space: string,
): Promise<Set<FinanceGrantCapability>> {
  const rows = await prisma.financeAccessGrant.findMany({
    where: { tenantId, userId, space, revokedAt: null },
    select: { capability: true },
  });
  return new Set(rows.map((r) => r.capability));
}

export interface FinanceGrantSpaceDTO {
  space: SpaceId;
  spaceName: string;
  /** O usuário já tem o espaço no cadastro? Sem ele, conceder não vale. */
  hasSpace: boolean;
  capabilities: FinanceGrantCapability[];
  /** A tela oferece "Visão consolidada" nesta linha? Só no hub, só para IA. */
  consolidatedAllowed: boolean;
  /** A tela oferece "Excluir cancelados"? Só para IA (Feature-081). */
  deleteAllowed: boolean;
}

function userHasSpace(
  user: { role: string; spaces: string[]; kind: string },
  space: SpaceId,
): boolean {
  // Administrador humano vê todos os espaços (`spaces` vazio); agente nunca é
  // administrador e fica sempre restrito aos espaços do cadastro.
  if (user.role === "admin" && user.kind !== "AI") return true;
  return user.spaces.includes(space);
}

/** Concessões ativas do usuário, espaço a espaço — para a tela do dono. */
export async function listFinanceGrants(
  userId: string,
  scope: UserScope,
): Promise<FinanceGrantSpaceDTO[]> {
  const { user } = await loadTenantMember(scope, userId);
  const rows = await prisma.financeAccessGrant.findMany({
    where: { tenantId: scope.tenantId, userId, revokedAt: null },
    select: { space: true, capability: true },
  });
  return financeSpaces().map((space) => ({
    space,
    spaceName: getSpace(space).name,
    hasSpace: userHasSpace(user, space),
    capabilities: FINANCE_GRANT_CAPABILITIES.filter((c) =>
      rows.some((r) => r.space === space && r.capability === c),
    ),
    consolidatedAllowed: space === COMPANY_HUB_SPACE && user.kind === "AI",
    deleteAllowed: user.kind === "AI",
  }));
}

/**
 * Define as capacidades do usuário num espaço: concede o que falta, revoga o
 * que sobrou, numa transação. Idempotente — mandar o mesmo conjunto de novo
 * não grava nada nem gera trilha.
 */
export async function setFinanceGrants(
  userId: string,
  space: string,
  requested: FinanceGrantCapability[],
  scope: UserScope,
): Promise<FinanceGrantSpaceDTO[]> {
  if (!isSpaceId(space) || !getSpace(space).showFinance) {
    throw new BadRequestError("Espaço sem módulo Financeiro.");
  }
  const desired = normalizeFinanceGrants(requested);

  let before: FinanceGrantCapability[] = [];
  try {
    before = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const { user } = await loadTenantMember(scope, userId, tx);
      assertConsolidatedGrantAllowed(user, space, desired);
      assertDeleteGrantAllowed(user, desired);
      if (desired.length && !userHasSpace(user, space)) {
        throw new BadRequestError(
          `${user.name} não tem o espaço ${getSpace(space).name} no cadastro. Libere o espaço antes de conceder acesso ao Financeiro dele.`,
        );
      }
      const current = await tx.financeAccessGrant.findMany({
        where: { tenantId: scope.tenantId, userId, space, revokedAt: null },
        select: { id: true, capability: true },
      });
      const now = new Date();
      const revoke = current.filter((g) => !desired.includes(g.capability));
      if (revoke.length) {
        await tx.financeAccessGrant.updateMany({
          where: { id: { in: revoke.map((g) => g.id) }, revokedAt: null },
          data: { revokedAt: now, revokedById: scope.actorId },
        });
      }
      const add = desired.filter(
        (c) => !current.some((g) => g.capability === c),
      );
      if (add.length) {
        await tx.financeAccessGrant.createMany({
          data: add.map((capability) => ({
            tenantId: scope.tenantId,
            userId,
            space,
            capability,
            grantedById: scope.actorId,
          })),
        });
      }
      return FINANCE_GRANT_CAPABILITIES.filter((c) =>
        current.some((g) => g.capability === c),
      );
    });
  } catch (err) {
    // Duas telas concedendo ao mesmo tempo: o índice parcial barra a
    // duplicata. Recarregar e tentar de novo resolve.
    if ((err as { code?: string })?.code === "P2002") {
      throw new ConflictError(
        "A permissão mudou em outra tela agora há pouco — recarregue e confira.",
      );
    }
    throw err;
  }

  if (before.join(",") !== desired.join(",")) {
    await recordActivity({
      tenantId: scope.tenantId,
      userId: scope.actorId,
      space,
      type: "PERMISSION_CHANGED",
      module: "financeiro",
      entity: "User",
      entityId: userId,
      changes: [
        {
          field: `financeiro:${space}`,
          from: before.length ? before.join(",") : null,
          to: desired.length ? desired.join(",") : null,
        },
      ],
    });
  }
  return listFinanceGrants(userId, scope);
}
