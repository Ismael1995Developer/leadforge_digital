/**
 * Repositório do módulo Vínculos — vínculo profissional de usuário por espaço.
 * Sócio: percentual do lucro, distribuído via `generatePartnerPayouts` (cron
 * mensal). CLT/Terceiro: salário fixo, sincronizado como despesa recorrente
 * no Financeiro (mesmo padrão de `syncToolInvoice`).
 */

import { prisma } from "@/lib/prisma";
import type { UserSpaceRole } from "@prisma/client";
import { isSpaceId, getSpace, type SpaceId } from "@/lib/spaces/config";
import {
  createInvoice,
  getRealizedProfit,
  PARTNER_PAYOUT_CATEGORY,
} from "@/lib/financeiro/repository";
import type { UserSpaceRoleDTO } from "./types";
import type { UserSpaceRolesInput } from "./validation";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Próxima data (YYYY-MM-DD) com esse dia do mês a partir de hoje (clampa no
 *  último dia do mês; sem `dueDay`, usa dia 5 como default). */
function nextOccurrence(dueDay: number | null): string {
  const day = dueDay ?? 5;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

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
 * Distribui o lucro realizado de `space` no mês/ano informado entre todos os
 * vínculos Sócio daquele espaço, proporcional ao `profitSharePercent` de
 * cada um. Idempotente por sócio (não duplica se já existe uma distribuição
 * daquele mês pra aquele vínculo). Retorna quantas distribuições novas foram
 * criadas.
 */
export async function generatePartnerPayouts(
  space: SpaceId,
  year: number,
  month: number,
): Promise<number> {
  const profit = await getRealizedProfit({ space, month, year });
  if (profit <= 0) return 0;

  const socios = await prisma.userSpaceRole.findMany({
    where: { space, tipo: "SOCIO" },
  });
  if (!socios.length) return 0;

  let created = 0;
  for (const role of socios) {
    const percent = role.profitSharePercent
      ? Number(role.profitSharePercent)
      : 0;
    if (percent <= 0) continue;

    // A fatura é sempre lançada com dueDate = hoje (data de geração), não a
    // data do mês/ano do lucro distribuído — então a checagem de idempotência
    // não pode filtrar por dueDate. O período distribuído fica gravado no
    // início da descrição (sem o percentual, que pode mudar entre chamadas).
    const periodMarker = `${PARTNER_PAYOUT_CATEGORY} — ${pad2(month)}/${year}`;
    const existing = await prisma.invoice.findFirst({
      where: {
        userSpaceRoleId: role.id,
        category: PARTNER_PAYOUT_CATEGORY,
        deletedAt: null,
        description: { startsWith: periodMarker },
      },
      select: { id: true },
    });
    if (existing) continue;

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
    );
    created++;
  }
  return created;
}
