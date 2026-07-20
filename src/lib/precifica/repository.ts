/**
 * Repositório do módulo LeadForge Precifica (Fase 1 — fundação financeira).
 * PostgreSQL via Prisma. Parâmetros de precificação, áreas técnicas e formas de
 * pagamento são GLOBAIS do tenant (padrão CompanyInfo, sem `space`) e valem
 * para a empresa toda.
 *
 * Despesas operacionais NÃO têm cadastro próprio aqui — o Financeiro já é o
 * sistema onde o usuário lança as contas a pagar recorrentes (pró-labore,
 * softwares, hospedagem...). `computeCostPerHour` LÊ essas faturas
 * (Invoice PAYABLE recorrentes, sem cliente vinculado) automaticamente, para
 * não duplicar o lançamento em dois lugares (decisão 2026-07-20, ver memory
 * leadforge-precifica). Ver memory leadforge-precifica.
 */

import { prisma } from "@/lib/prisma";
import type {
  PricingSettings,
  TechnicalArea,
  PaymentMethod,
} from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { NotFoundError, BadRequestError } from "@/lib/api";
import { monthsForCadence } from "@/lib/shared/recurrence";
import {
  type PricingSettingsDTO,
  type TechnicalAreaDTO,
  type PaymentMethodDTO,
  type CostPerHourDTO,
} from "./types";
import type {
  PricingSettingsInput,
  TechnicalAreaCreateInput,
  TechnicalAreaUpdateInput,
  PaymentMethodCreateInput,
  PaymentMethodUpdateInput,
} from "./validation";

const TENANT_ID = "leadforge";
// Espaço de finanças pessoais (ver lib/spaces/config) — nunca conta como custo
// operacional da empresa no custo por hora.
const PERSONAL_SPACE = "particular";

function dec(d: Prisma.Decimal | null): number {
  return d == null ? 0 : Number(d);
}

function iso(d: Date | null): string | null {
  return d ? d.toISOString() : null;
}

// ============================ Parâmetros globais ============================

const DEFAULT_SETTINGS = {
  productiveHoursMonth: 0,
  defaultMargin: 0.35,
  minimumMargin: 0.2,
  operationalReserve: 0.1,
  defaultTaxRate: 0.06,
  defaultCommission: 0,
  roundingRule: 10,
};

function toSettingsDTO(s: PricingSettings): PricingSettingsDTO {
  return {
    id: s.id,
    tenantId: s.tenantId,
    productiveHoursMonth: dec(s.productiveHoursMonth),
    defaultMargin: dec(s.defaultMargin),
    minimumMargin: dec(s.minimumMargin),
    operationalReserve: dec(s.operationalReserve),
    defaultTaxRate: dec(s.defaultTaxRate),
    defaultCommission: dec(s.defaultCommission),
    roundingRule: s.roundingRule,
    updatedById: s.updatedById,
    updatedAt: s.updatedAt.toISOString(),
  };
}

/** Lê os parâmetros globais, criando o singleton com defaults se não existir. */
export async function getPricingSettings(): Promise<PricingSettingsDTO> {
  const existing = await prisma.pricingSettings.findUnique({
    where: { tenantId: TENANT_ID },
  });
  if (existing) return toSettingsDTO(existing);
  const created = await prisma.pricingSettings.create({
    data: { tenantId: TENANT_ID, ...DEFAULT_SETTINGS },
  });
  return toSettingsDTO(created);
}

export async function updatePricingSettings(
  input: PricingSettingsInput,
  userId?: string,
): Promise<PricingSettingsDTO> {
  // §26: a soma dos percentuais de venda não pode fechar/estourar 100%.
  const pctSum =
    input.defaultMargin + input.defaultTaxRate + input.defaultCommission;
  if (pctSum >= 1) {
    throw new BadRequestError(
      "A soma de margem, impostos e comissão não pode chegar a 100%.",
    );
  }
  if (input.minimumMargin > input.defaultMargin) {
    throw new BadRequestError(
      "A margem mínima não pode ser maior que a margem padrão.",
    );
  }
  const data = {
    productiveHoursMonth: input.productiveHoursMonth,
    defaultMargin: input.defaultMargin,
    minimumMargin: input.minimumMargin,
    operationalReserve: input.operationalReserve,
    defaultTaxRate: input.defaultTaxRate,
    defaultCommission: input.defaultCommission,
    roundingRule: input.roundingRule ?? DEFAULT_SETTINGS.roundingRule,
    updatedById: userId ?? null,
  };
  const saved = await prisma.pricingSettings.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, ...data },
    update: data,
  });
  return toSettingsDTO(saved);
}

// ============================ Custo por hora (lê do Financeiro) ============================

/**
 * Custo operacional mensal = Σ das faturas PAYABLE recorrentes do Financeiro
 * que representam despesa da EMPRESA (sem `clientId` — não é custo de um
 * projeto/cliente específico) fora do espaço de finanças pessoais, convertidas
 * a valor mensal equivalente pela cadência. Custo-base/hora = custo
 * operacional ÷ horas produtivas (§6).
 *
 * Cada série recorrente do Financeiro materializa várias ocorrências futuras
 * (ver `materializeThroughYearEnd` em lib/financeiro/repository.ts); só a
 * ocorrência ainda não sucedida (`recurringSpawned: false`) representa a
 * série — usá-la evita somar o mesmo gasto mensal várias vezes.
 */
export async function computeCostPerHour(): Promise<CostPerHourDTO> {
  const [settings, payables] = await Promise.all([
    getPricingSettings(),
    prisma.invoice.findMany({
      where: {
        tenantId: TENANT_ID,
        type: "PAYABLE",
        recurring: true,
        recurringSpawned: false,
        clientId: null,
        space: { not: PERSONAL_SPACE },
        status: { not: "CANCELLED" },
        deletedAt: null,
      },
      select: { amount: true, recurrenceCadence: true },
    }),
  ]);

  const monthlyOperationalCost = payables.reduce(
    (sum, p) => sum + dec(p.amount) / monthsForCadence(p.recurrenceCadence),
    0,
  );
  const hours = settings.productiveHoursMonth;
  const baseCostPerHour = hours > 0 ? monthlyOperationalCost / hours : null;

  return {
    monthlyOperationalCost,
    productiveHoursMonth: hours,
    baseCostPerHour,
    sharedExpenseCount: payables.length,
  };
}

// ============================ Áreas técnicas ============================

function toAreaDTO(
  a: TechnicalArea,
  baseCostPerHour?: number | null,
): TechnicalAreaDTO {
  const factor = dec(a.technicalFactor);
  return {
    id: a.id,
    tenantId: a.tenantId,
    name: a.name,
    technicalFactor: factor,
    position: a.position,
    active: a.active,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    deletedAt: iso(a.deletedAt),
    hourlyCost: baseCostPerHour != null ? baseCostPerHour * factor : null,
  };
}

export async function listTechnicalAreas(): Promise<TechnicalAreaDTO[]> {
  const [rows, cost] = await Promise.all([
    prisma.technicalArea.findMany({
      where: { tenantId: TENANT_ID, deletedAt: null },
      orderBy: [{ position: "asc" }, { name: "asc" }],
    }),
    computeCostPerHour(),
  ]);
  return rows.map((a) => toAreaDTO(a, cost.baseCostPerHour));
}

export async function createTechnicalArea(
  input: TechnicalAreaCreateInput,
): Promise<TechnicalAreaDTO> {
  const max = await prisma.technicalArea.aggregate({
    where: { tenantId: TENANT_ID },
    _max: { position: true },
  });
  const created = await prisma.technicalArea.create({
    data: {
      tenantId: TENANT_ID,
      name: input.name,
      technicalFactor: input.technicalFactor,
      active: input.active ?? true,
      position: (max._max.position ?? 0) + 1,
    },
  });
  return toAreaDTO(created);
}

export async function updateTechnicalArea(
  id: string,
  input: TechnicalAreaUpdateInput,
): Promise<TechnicalAreaDTO> {
  const area = await prisma.technicalArea.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
  });
  if (!area) throw new NotFoundError("Área técnica não encontrada");
  const updated = await prisma.technicalArea.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.technicalFactor !== undefined
        ? { technicalFactor: input.technicalFactor }
        : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  });
  return toAreaDTO(updated);
}

export async function deleteTechnicalArea(id: string): Promise<void> {
  const area = await prisma.technicalArea.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
  });
  if (!area) throw new NotFoundError("Área técnica não encontrada");
  await prisma.technicalArea.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ============================ Formas de pagamento ============================

function toPaymentMethodDTO(p: PaymentMethod): PaymentMethodDTO {
  return {
    id: p.id,
    tenantId: p.tenantId,
    name: p.name,
    feePercentage: dec(p.feePercentage),
    feeFixed: dec(p.feeFixed),
    maxInstallments: p.maxInstallments,
    settlementDays: p.settlementDays,
    feePolicy: p.feePolicy,
    active: p.active,
    position: p.position,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    deletedAt: iso(p.deletedAt),
  };
}

export async function listPaymentMethods(): Promise<PaymentMethodDTO[]> {
  const rows = await prisma.paymentMethod.findMany({
    where: { tenantId: TENANT_ID, deletedAt: null },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });
  return rows.map(toPaymentMethodDTO);
}

export async function createPaymentMethod(
  input: PaymentMethodCreateInput,
): Promise<PaymentMethodDTO> {
  const max = await prisma.paymentMethod.aggregate({
    where: { tenantId: TENANT_ID },
    _max: { position: true },
  });
  const created = await prisma.paymentMethod.create({
    data: {
      tenantId: TENANT_ID,
      name: input.name,
      feePercentage: input.feePercentage,
      feeFixed: input.feeFixed,
      maxInstallments: input.maxInstallments,
      settlementDays: input.settlementDays,
      feePolicy: input.feePolicy,
      active: input.active ?? true,
      position: (max._max.position ?? 0) + 1,
    },
  });
  return toPaymentMethodDTO(created);
}

export async function updatePaymentMethod(
  id: string,
  input: PaymentMethodUpdateInput,
): Promise<PaymentMethodDTO> {
  const pm = await prisma.paymentMethod.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
  });
  if (!pm) throw new NotFoundError("Forma de pagamento não encontrada");
  const updated = await prisma.paymentMethod.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.feePercentage !== undefined
        ? { feePercentage: input.feePercentage }
        : {}),
      ...(input.feeFixed !== undefined ? { feeFixed: input.feeFixed } : {}),
      ...(input.maxInstallments !== undefined
        ? { maxInstallments: input.maxInstallments }
        : {}),
      ...(input.settlementDays !== undefined
        ? { settlementDays: input.settlementDays }
        : {}),
      ...(input.feePolicy !== undefined ? { feePolicy: input.feePolicy } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  });
  return toPaymentMethodDTO(updated);
}

export async function deletePaymentMethod(id: string): Promise<void> {
  const pm = await prisma.paymentMethod.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
  });
  if (!pm) throw new NotFoundError("Forma de pagamento não encontrada");
  await prisma.paymentMethod.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
