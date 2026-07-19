/**
 * Repositório do módulo LeadForge Precifica (Fase 1 — fundação financeira).
 * PostgreSQL via Prisma. Estas configs são GLOBAIS do tenant (padrão CompanyInfo,
 * sem `space`): parâmetros de precificação, despesas, áreas técnicas e formas de
 * pagamento valem para a empresa toda. Motor de custo/hora incluído.
 * Ver memory leadforge-precifica.
 */

import { prisma } from "@/lib/prisma";
import type {
  PricingSettings,
  ExpenseCategory,
  Expense,
  TechnicalArea,
  PaymentMethod,
  Prisma,
} from "@prisma/client";
import { NotFoundError, BadRequestError } from "@/lib/api";
import {
  PERIODICITY_MONTHLY_DIVISOR,
  type PricingSettingsDTO,
  type ExpenseCategoryDTO,
  type ExpenseDTO,
  type TechnicalAreaDTO,
  type PaymentMethodDTO,
  type CostPerHourDTO,
} from "./types";
import type {
  PricingSettingsInput,
  ExpenseCategoryInput,
  ExpenseCreateInput,
  ExpenseUpdateInput,
  TechnicalAreaCreateInput,
  TechnicalAreaUpdateInput,
  PaymentMethodCreateInput,
  PaymentMethodUpdateInput,
} from "./validation";

const TENANT_ID = "leadforge";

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

// ============================ Categorias de despesa ============================

/** As 10 categorias predefinidas do spec (§5.1) — criadas sob demanda. */
const PREDEFINED_CATEGORIES: { slug: string; name: string }[] = [
  { slug: "pro-labore", name: "Pró-labore e pessoal" },
  { slug: "softwares", name: "Softwares e licenças" },
  { slug: "hospedagem", name: "Hospedagem e infraestrutura" },
  { slug: "contabilidade", name: "Contabilidade e administrativo" },
  { slug: "comunicacao", name: "Comunicação e internet" },
  { slug: "marketing", name: "Marketing e vendas" },
  { slug: "equipamentos", name: "Equipamentos e depreciação" },
  { slug: "terceirizados", name: "Serviços terceirizados" },
  { slug: "taxas-bancarias", name: "Taxas bancárias" },
  { slug: "outras", name: "Outras despesas operacionais" },
];

/** Garante que as categorias predefinidas existam (idempotente). */
async function ensurePredefinedCategories(): Promise<void> {
  const count = await prisma.expenseCategory.count({
    where: { tenantId: TENANT_ID, deletedAt: null },
  });
  if (count > 0) return;
  await prisma.expenseCategory.createMany({
    data: PREDEFINED_CATEGORIES.map((c, i) => ({
      tenantId: TENANT_ID,
      slug: c.slug,
      name: c.name,
      position: i,
    })),
    skipDuplicates: true,
  });
}

function toCategoryDTO(
  c: ExpenseCategory & { _count?: { expenses: number } },
): ExpenseCategoryDTO {
  return {
    id: c.id,
    tenantId: c.tenantId,
    name: c.name,
    slug: c.slug,
    position: c.position,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: iso(c.deletedAt),
    expenseCount: c._count?.expenses,
  };
}

export async function listExpenseCategories(): Promise<ExpenseCategoryDTO[]> {
  await ensurePredefinedCategories();
  const rows = await prisma.expenseCategory.findMany({
    where: { tenantId: TENANT_ID, deletedAt: null },
    orderBy: [{ position: "asc" }, { name: "asc" }],
    include: {
      _count: {
        select: { expenses: { where: { deletedAt: null } } },
      },
    },
  });
  return rows.map(toCategoryDTO);
}

export async function createExpenseCategory(
  input: ExpenseCategoryInput,
): Promise<ExpenseCategoryDTO> {
  const max = await prisma.expenseCategory.aggregate({
    where: { tenantId: TENANT_ID },
    _max: { position: true },
  });
  const slug = `custom-${Date.now().toString(36)}`;
  const created = await prisma.expenseCategory.create({
    data: {
      tenantId: TENANT_ID,
      name: input.name,
      slug,
      position: (max._max.position ?? 0) + 1,
    },
  });
  return toCategoryDTO(created);
}

export async function renameExpenseCategory(
  id: string,
  input: ExpenseCategoryInput,
): Promise<ExpenseCategoryDTO> {
  const cat = await prisma.expenseCategory.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
  });
  if (!cat) throw new NotFoundError("Categoria não encontrada");
  const updated = await prisma.expenseCategory.update({
    where: { id },
    data: { name: input.name },
  });
  return toCategoryDTO(updated);
}

export async function deleteExpenseCategory(id: string): Promise<void> {
  const cat = await prisma.expenseCategory.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
    include: {
      _count: { select: { expenses: { where: { deletedAt: null } } } },
    },
  });
  if (!cat) throw new NotFoundError("Categoria não encontrada");
  if (cat._count.expenses > 0) {
    throw new BadRequestError(
      "Categoria com despesas ativas não pode ser excluída. Mova ou exclua as despesas antes.",
    );
  }
  await prisma.expenseCategory.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ============================ Despesas ============================

function monthlyEquivalent(amount: number, periodicity: string): number {
  const divisor =
    PERIODICITY_MONTHLY_DIVISOR[
      periodicity as keyof typeof PERIODICITY_MONTHLY_DIVISOR
    ] ?? 1;
  return divisor > 0 ? amount / divisor : 0;
}

function toExpenseDTO(
  e: Expense & { category?: { name: string } | null },
): ExpenseDTO {
  const amount = dec(e.amount);
  return {
    id: e.id,
    tenantId: e.tenantId,
    categoryId: e.categoryId,
    name: e.name,
    amount,
    monthlyAmount: monthlyEquivalent(amount, e.periodicity),
    periodicity: e.periodicity,
    kind: e.kind,
    startDate: iso(e.startDate),
    endDate: iso(e.endDate),
    active: e.active,
    notes: e.notes,
    createdById: e.createdById,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
    deletedAt: iso(e.deletedAt),
    categoryName: e.category?.name ?? null,
  };
}

export async function listExpenses(filters?: {
  categoryId?: string;
  kind?: string;
}): Promise<ExpenseDTO[]> {
  const rows = await prisma.expense.findMany({
    where: {
      tenantId: TENANT_ID,
      deletedAt: null,
      ...(filters?.categoryId ? { categoryId: filters.categoryId } : {}),
      ...(filters?.kind ? { kind: filters.kind as Expense["kind"] } : {}),
    },
    orderBy: [{ active: "desc" }, { name: "asc" }],
    include: { category: { select: { name: true } } },
  });
  return rows.map(toExpenseDTO);
}

function toDateOrNull(s?: string): Date | null {
  return s ? new Date(`${s}T00:00:00.000Z`) : null;
}

export async function createExpense(
  input: ExpenseCreateInput,
  userId?: string,
): Promise<ExpenseDTO> {
  const category = await prisma.expenseCategory.findFirst({
    where: { id: input.categoryId, tenantId: TENANT_ID, deletedAt: null },
    select: { id: true, name: true },
  });
  if (!category) throw new BadRequestError("Categoria inválida");
  const created = await prisma.expense.create({
    data: {
      tenantId: TENANT_ID,
      categoryId: input.categoryId,
      name: input.name,
      amount: input.amount,
      periodicity: input.periodicity,
      kind: input.kind,
      startDate: toDateOrNull(input.startDate),
      endDate: toDateOrNull(input.endDate),
      active: input.active ?? true,
      notes: input.notes ?? null,
      createdById: userId ?? null,
    },
    include: { category: { select: { name: true } } },
  });
  return toExpenseDTO(created);
}

export async function updateExpense(
  id: string,
  input: ExpenseUpdateInput,
): Promise<ExpenseDTO> {
  const expense = await prisma.expense.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
  });
  if (!expense) throw new NotFoundError("Despesa não encontrada");
  if (input.categoryId) {
    const cat = await prisma.expenseCategory.findFirst({
      where: { id: input.categoryId, tenantId: TENANT_ID, deletedAt: null },
      select: { id: true },
    });
    if (!cat) throw new BadRequestError("Categoria inválida");
  }
  const updated = await prisma.expense.update({
    where: { id },
    data: {
      ...(input.categoryId !== undefined
        ? { categoryId: input.categoryId }
        : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.amount !== undefined ? { amount: input.amount } : {}),
      ...(input.periodicity !== undefined
        ? { periodicity: input.periodicity }
        : {}),
      ...(input.kind !== undefined ? { kind: input.kind } : {}),
      ...(input.startDate !== undefined
        ? { startDate: toDateOrNull(input.startDate) }
        : {}),
      ...(input.endDate !== undefined
        ? { endDate: toDateOrNull(input.endDate) }
        : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.notes !== undefined ? { notes: input.notes ?? null } : {}),
    },
    include: { category: { select: { name: true } } },
  });
  return toExpenseDTO(updated);
}

export async function deleteExpense(id: string): Promise<void> {
  const expense = await prisma.expense.findFirst({
    where: { id, tenantId: TENANT_ID, deletedAt: null },
  });
  if (!expense) throw new NotFoundError("Despesa não encontrada");
  await prisma.expense.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ============================ Custo por hora ============================

/**
 * Custo operacional mensal = Σ despesas COMPARTILHADAS ativas em valor mensal
 * equivalente. Custo-base/hora = custo operacional ÷ horas produtivas (§6).
 */
export async function computeCostPerHour(): Promise<CostPerHourDTO> {
  const [settings, shared] = await Promise.all([
    getPricingSettings(),
    prisma.expense.findMany({
      where: {
        tenantId: TENANT_ID,
        deletedAt: null,
        active: true,
        kind: "SHARED",
      },
      select: { amount: true, periodicity: true },
    }),
  ]);

  const monthlyOperationalCost = shared.reduce(
    (sum, e) => sum + monthlyEquivalent(dec(e.amount), e.periodicity),
    0,
  );
  const hours = settings.productiveHoursMonth;
  const baseCostPerHour = hours > 0 ? monthlyOperationalCost / hours : null;

  return {
    monthlyOperationalCost,
    productiveHoursMonth: hours,
    baseCostPerHour,
    sharedExpenseCount: shared.length,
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
