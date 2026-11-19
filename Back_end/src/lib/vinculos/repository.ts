/**
 * Repositório do módulo Vínculos — vínculo profissional de usuário por espaço.
 * Sócio: percentual do lucro, distribuído via `generatePartnerPayouts` (cron
 * mensal). CLT/Terceiro: salário fixo, sincronizado como despesa recorrente
 * no Financeiro (mesmo padrão de `syncToolInvoice`).
 */

import { prisma } from "@backend/lib/prisma";
import type { UserSpaceRole } from "@prisma/client";
import { isSpaceId, getSpace, type SpaceId } from "@backend/lib/spaces/config";
import {
  createInvoice,
  getRealizedProfit,
  getDistributableProfit,
  PARTNER_PAYOUT_CATEGORY,
} from "@backend/lib/financeiro/repository";
import type { UserSpaceRoleDTO } from "./types";
import type { UserSpaceRolesInput } from "./validation";
import { startOfDay } from "@backend/lib/shared/dates";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Próxima data (YYYY-MM-DD) com esse dia do mês a partir de hoje (clampa no
 *  último dia do mês; sem `dueDay`, usa dia 5 como default). */
function nextOccurrence(dueDay: number | null): string {
  const day = dueDay ?? 5;
  const today = startOfDay();

  const build = (year: number, month: number) => {
    const lastDay = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(day, lastDay));
  };

  let candidate = build(today.getFullYear(), today.getMonth());
  if (candidate < today) {
    candidate = build(today.getFullYear(), today.getMonth() + 1);
  }
  return `${candidate.getFullYear()}-${pad2(candidate.getMonth() + 1)}-${pad2(candidate.getDate())}`;
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toDTO(r: UserSpaceRole): UserSpaceRoleDTO {
  return {
    ...r,
    space: (isSpaceId(r.space) ? r.space : "marketing") as SpaceId,
    salary: r.salary == null ? null : Number(r.salary),
    profitSharePercent:
      r.profitSharePercent == null ? null : Number(r.profitSharePercent),
    departamentos: r.departamentos ?? [],
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listUserSpaceRoles(
  userId: string,
): Promise<UserSpaceRoleDTO[]> {
  const rows = await prisma.userSpaceRole.findMany({
    where: { userId },
    orderBy: { space: "asc" },
  });
  return rows.map(toDTO);
}

/**
 * Sincroniza o salário de um vínculo CLT/Terceiro como despesa recorrente no
 * Financeiro. Idempotente (não duplica se já existe um Invoice com esse
 * `userSpaceRoleId`). Só sincroniza se o espaço tiver o módulo Financeiro
 * habilitado (`showFinance`) — MyFamily, por exemplo, não tem Financeiro
 * próprio, então o vínculo ali é só informativo.
 */
async function syncUserSpaceRoleInvoice(
  role: UserSpaceRoleDTO,
  userName: string,
  userId?: string,
): Promise<void> {
  if (role.tipo === "SOCIO") return;
  if (!role.salary || role.salary <= 0) return;
  if (!getSpace(role.space).showFinance) return;

  const existing = await prisma.invoice.findFirst({
    where: { userSpaceRoleId: role.id, deletedAt: null },
    select: { id: true },
  });
  if (existing) return;

  await createInvoice(
    {
      type: "PAYABLE",
      description:
        (role.tipo === "CLT" ? "Pagar colaborador" : "Pagar terceiro") +
        " — " +
        userName,
      amount: role.salary,
      dueDate: nextOccurrence(role.dueDay),
      recurring: true,
      category: role.tipo === "CLT" ? "Folha de pagamento" : "Terceiros",
      userSpaceRoleId: role.id,
    },
    userId,
    role.space,
  );
}

/**
 * Substitui o conjunto de vínculos de um usuário — faz diff por `space` em
 * vez de apagar-e-recriar tudo, pra preservar o `id` (e portanto o vínculo
 * com `Invoice.userSpaceRoleId` já sincronizado) quando um vínculo existente
 * só teve um campo editado.
 */
export async function replaceUserSpaceRoles(
  userId: string,
  userName: string,
  input: UserSpaceRolesInput,
): Promise<UserSpaceRoleDTO[]> {
  const existing = await prisma.userSpaceRole.findMany({ where: { userId } });
  const submittedSpaces = new Set(input.map((r) => r.space));

  const toRemove = existing.filter((r) => !submittedSpaces.has(r.space));
  if (toRemove.length) {
    await prisma.userSpaceRole.deleteMany({
      where: { id: { in: toRemove.map((r) => r.id) } },
    });
  }

  const results: UserSpaceRoleDTO[] = [];
  for (const row of input) {
    const data = {
      tipo: row.tipo,
      cargo: row.cargo ?? null,
      departamentos: row.departamentos ?? [],
      salary: row.tipo === "SOCIO" ? null : (row.salary ?? null),
      profitSharePercent:
        row.tipo === "SOCIO" ? (row.profitSharePercent ?? null) : null,
      dueDay: row.dueDay ?? null,
    };
    const saved = await prisma.userSpaceRole.upsert({
      where: { userId_space: { userId, space: row.space } },
      create: { userId, space: row.space, ...data },
      update: data,
    });
    const dto = toDTO(saved);
    await syncUserSpaceRoleInvoice(dto, userName, undefined);
    results.push(dto);
  }
  return results;
}

/**
 * Sócios do espaço DENTRO do tenant. `UserSpaceRole` não tem `tenantId` (o
 * vínculo é da pessoa, por espaço): o tenant se prova pelo vínculo ativo da
 * pessoa com ele. Sem isso, o resumo e a distribuição de um tenant listariam
 * — e lançariam pagamento para — sócios de outro tenant com o mesmo espaço.
 */
export async function listTenantPartners(space: string, tenantId: string) {
  return prisma.userSpaceRole.findMany({
    where: {
      space,
      tipo: "SOCIO",
      user: { tenantMemberships: { some: { tenantId, active: true } } },
    },
    include: { user: { select: { name: true } } },
  });
}

/** Base de cálculo da distribuição de lucro aos sócios. */
export type PayoutBase =
  | { mode: "month"; year: number; month: number }
  | { mode: "accumulated" };

/**
 * Distribui lucro entre os vínculos Sócio de `space`, proporcional ao
 * `profitSharePercent` de cada um. A base pode ser:
 * - `month`: lucro REALIZADO do mês/ano (receitas−despesas pagas naquele mês).
 *   Idempotente por sócio/mês (marcador `... — MM/AAAA` na descrição).
 * - `accumulated`: lucro ACUMULADO disponível (fundo de caixa distribuível).
 *   Cada distribuição vira um payout que reduz o pool, então reexecutar
 *   recomputa o que resta (marcador com a data no lugar do mês).
 * Retorna quantas distribuições novas foram criadas.
 */
export async function generatePartnerPayouts(
  space: SpaceId,
  base: PayoutBase,
  /** Tenant já resolvido e conferido por quem chamou (rota sensível). */
  tenantId: string,
): Promise<number> {
  const profit =
    base.mode === "month"
      ? await getRealizedProfit({
          space,
          month: base.month,
          year: base.year,
          tenantId,
        })
      : await getDistributableProfit(space, tenantId);
  if (profit <= 0) return 0;

  const socios = await listTenantPartners(space, tenantId);
  if (!socios.length) return 0;

  // Marcador do período distribuído, gravado no início da descrição (a fatura
  // é sempre lançada com dueDate = hoje, então a idempotência é pela descrição,
  // não por data). No modo mês é o próprio mês/ano (idempotente por mês); no
  // acumulado é a data de hoje (self-limitante — o pool cai a cada distribuição).
  const periodMarker =
    base.mode === "month"
      ? `${PARTNER_PAYOUT_CATEGORY} — ${pad2(base.month)}/${base.year}`
      : `${PARTNER_PAYOUT_CATEGORY} — acumulado ${todayStr()}`;

  // Feature-045.8: quem já recebeu neste período sai numa consulta só (antes,
  // uma por sócio).
  const alreadyPaid = new Set(
    (
      await prisma.invoice.findMany({
        where: {
          userSpaceRoleId: { in: socios.map((role) => role.id) },
          category: PARTNER_PAYOUT_CATEGORY,
          deletedAt: null,
          description: { startsWith: periodMarker },
        },
        select: { userSpaceRoleId: true },
      })
    ).map((row) => row.userSpaceRoleId),
  );

  let created = 0;
  for (const role of socios) {
    const percent = role.profitSharePercent
      ? Number(role.profitSharePercent)
      : 0;
    if (percent <= 0) continue;
    if (alreadyPaid.has(role.id)) continue;

    await createInvoice(
      {
        type: "PAYABLE",
        description: `${periodMarker} (${percent}%)`,
        amount: (profit * percent) / 100,
        dueDate: todayStr(),
        recurring: false,
        category: PARTNER_PAYOUT_CATEGORY,
        userSpaceRoleId: role.id,
      },
      undefined,
      space,
      // O lucro foi apurado neste tenant; o pagamento tem que nascer nele
      // também. Sem isto o cálculo olhava um caixa e a gravação outro.
      tenantId,
    );
    created++;
  }
  return created;
}
