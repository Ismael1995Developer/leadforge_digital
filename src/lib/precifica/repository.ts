/**
 * Repositório do módulo LeadForge Precifica (Fase 1 — fundação financeira).
 * PostgreSQL via Prisma. Parâmetros de precificação são GLOBAIS do tenant
 * (padrão CompanyInfo, sem `space`) e valem para a empresa toda.
 *
 * Áreas técnicas são constantes fixas (ver areas-tecnicas.ts).
 * Formas de pagamento vêm do Mercado Pago no checkout.
 *
 * Despesas operacionais NÃO têm cadastro próprio aqui — o Financeiro já é o
 * sistema onde o usuário lança as contas a pagar recorrentes (pró-labore,
 * softwares, hospedagem...). `computeCostPerHour` LÊ essas faturas
 * (Invoice PAYABLE recorrentes, sem cliente vinculado) automaticamente, para
 * não duplicar o lançamento em dois lugares (decisão 2026-07-20, ver memory
 * leadforge-precifica). Ver memory leadforge-precifica.
 */

import { prisma } from "@/lib/prisma";
import type { PricingSettings } from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { BadRequestError } from "@/lib/api";
import { monthsForCadence } from "@/lib/shared/recurrence";
import { currentOccurrencePerSeries } from "@/lib/financeiro/recorrentes";
import { type PricingSettingsDTO, type CostPerHourDTO } from "./types";
import type { PricingSettingsInput } from "./validation";

const TENANT_ID = "leadforge";
const PERSONAL_SPACE = "particular";

function dec(d: Prisma.Decimal | null): number {
  return d == null ? 0 : Number(d);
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
 * Cada série recorrente tem várias ocorrências já materializadas (uma por
 * mês até dezembro — ver lib/financeiro/repository); soma-se só a ocorrência
 * ATUAL de cada série (currentOccurrencePerSeries), não todas, senão o custo
 * ficaria multiplicado pelo número de meses já gerados.
 */
export async function computeCostPerHour(): Promise<CostPerHourDTO> {
  const [settings, payables] = await Promise.all([
    getPricingSettings(),
    prisma.invoice.findMany({
      where: {
        tenantId: TENANT_ID,
        type: "PAYABLE",
        recurring: true,
        clientId: null,
        space: { not: PERSONAL_SPACE },
        status: { not: "CANCELLED" },
        deletedAt: null,
      },
      select: {
        id: true,
        amount: true,
        recurrenceCadence: true,
        recurringGroupId: true,
        dueDate: true,
      },
    }),
  ]);

  const current = currentOccurrencePerSeries(payables);
  const monthlyOperationalCost = current.reduce(
    (sum, p) => sum + dec(p.amount) / monthsForCadence(p.recurrenceCadence),
    0,
  );
  const hours = settings.productiveHoursMonth;
  const baseCostPerHour = hours > 0 ? monthlyOperationalCost / hours : null;

  return {
    monthlyOperationalCost,
    productiveHoursMonth: hours,
    baseCostPerHour,
    sharedExpenseCount: current.length,
  };
}
