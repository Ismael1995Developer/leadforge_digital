/**
 * Repositório do módulo Cupons — CRUD do painel (escopado pelo espaço ativo,
 * soft delete) + as duas funções usadas pelo checkout público (sem sessão,
 * `space` explícito): validar um cupom e contar o uso quando o projeto é
 * de fato enviado. Ver Front_End/src/app/api/public/projetos-solar/cupom/route.ts.
 */

import { prisma } from "@backend/lib/prisma";
import type { Coupon, Prisma } from "@prisma/client";
import { NotFoundError, ConflictError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import type {
  CouponDTO,
  CouponListFilters,
  CouponValidationResult,
} from "./types";
import type { CouponCreateInput, CouponUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

function toCouponDTO(c: Coupon): CouponDTO {
  return {
    ...c,
    minSpend: c.minSpend == null ? null : Number(c.minSpend),
    validFrom: c.validFrom ? c.validFrom.toISOString() : null,
    validUntil: c.validUntil ? c.validUntil.toISOString() : null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
  };
}

// ------------------------------ Painel (com sessão) ------------------------------

export async function listCoupons(
  filters: CouponListFilters = {},
): Promise<CouponDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.CouponWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.activeOnly) where.active = true;
  const rows = await prisma.coupon.findMany({
    where,
    orderBy: [{ active: "desc" }, { createdAt: "desc" }],
  });
  return rows.map(toCouponDTO);
}

export async function getCoupon(id: string): Promise<CouponDTO | null> {
  const space = await getActiveSpaceId();
  const c = await prisma.coupon.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  return c ? toCouponDTO(c) : null;
}

export async function createCoupon(
  input: CouponCreateInput,
  userId?: string,
): Promise<CouponDTO> {
  const space = await getActiveSpaceId();
  const dup = await prisma.coupon.findFirst({
    where: { tenantId: TENANT_ID, space, code: input.code, deletedAt: null },
    select: { id: true },
  });
  if (dup) throw new ConflictError("Já existe um cupom com esse código");
  const c = await prisma.coupon.create({
    data: { ...input, tenantId: TENANT_ID, space, createdById: userId ?? null },
  });
  return toCouponDTO(c);
}

export async function updateCoupon(
  id: string,
  input: CouponUpdateInput,
): Promise<CouponDTO> {
  const existing = await getCoupon(id);
  if (!existing) throw new NotFoundError("Cupom não encontrado");
  if (input.code && input.code !== existing.code) {
    const dup = await prisma.coupon.findFirst({
      where: {
        tenantId: TENANT_ID,
        space: existing.space,
        code: input.code,
        deletedAt: null,
        NOT: { id },
      },
      select: { id: true },
    });
    if (dup) throw new ConflictError("Já existe um cupom com esse código");
  }
  const c = await prisma.coupon.update({ where: { id }, data: input });
  return toCouponDTO(c);
}

export async function softDeleteCoupon(id: string): Promise<void> {
  const existing = await getCoupon(id);
  if (!existing) throw new NotFoundError("Cupom não encontrado");
  await prisma.coupon.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ------------------------------ Checkout público (sem sessão) ------------------------------

/** Valida um cupom pro checkout de um espaço específico (sem depender de sessão/cookie). */
export async function validateCouponForCheckout(
  space: string,
  code: string,
  amount: number,
): Promise<CouponValidationResult> {
  const c = await prisma.coupon.findFirst({
    where: {
      tenantId: TENANT_ID,
      space,
      code: code.trim().toUpperCase(),
      deletedAt: null,
    },
  });
  if (!c) return { ok: false, reason: "not_found" };
  if (!c.active) return { ok: false, reason: "inactive" };
  const now = new Date();
  if (c.validFrom && now < c.validFrom)
    return { ok: false, reason: "not_yet_valid" };
  if (c.validUntil && now > c.validUntil)
    return { ok: false, reason: "expired" };
  if (c.usageLimit != null && c.usageCount >= c.usageLimit)
    return { ok: false, reason: "usage_limit_reached" };
  if (c.minSpend != null && amount < Number(c.minSpend))
    return { ok: false, reason: "below_min_spend" };
  return {
    ok: true,
    discountPercentage: c.discountPercentage,
    description: c.description,
  };
}

/** Incrementa o contador de uso (chamado só quando o pedido é de fato enviado). */
export async function incrementCouponUsage(
  space: string,
  code: string,
): Promise<void> {
  await prisma.coupon.updateMany({
    where: {
      tenantId: TENANT_ID,
      space,
      code: code.trim().toUpperCase(),
      deletedAt: null,
    },
    data: { usageCount: { increment: 1 } },
  });
}
