/**
 * LeadForge Precifica — Fase 3: resolução da simulação. Busca no banco o
 * contexto (settings, custo/hora, área técnica, complexidade, SLA, forma de
 * pagamento e, se houver, os defaults do serviço) e chama o motor puro
 * (motor.ts). Server-only (usa prisma). Ver memory leadforge-precifica.
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { BadRequestError } from "@/lib/api";
import { computeCostPerHour, getPricingSettings } from "./repository";
import {
  computeQuote,
  computeTraffic,
  type QuoteContext,
  type QuoteResult,
  type PriceTier,
  type TrafficResult,
} from "./motor";

const TENANT_ID = "leadforge";

const num = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number());

/** Body da simulação. Pode partir de um serviço (herda defaults) ou manual. */
export const simulationSchema = z.object({
  serviceId: z.string().optional(),
  clientId: z.string().optional(),
  // Overrides (se serviceId vier, sobrescrevem os defaults do serviço):
  hours: num.pipe(z.number().nonnegative()).optional(),
  technicalAreaId: z.string().optional(),
  complexityId: z.string().optional(),
  slaId: z.string().optional(),
  paymentMethodId: z.string().optional(),
  directCosts: num.pipe(z.number().nonnegative()).optional(),
  thirdPartyCosts: num.pipe(z.number().nonnegative()).optional(),
  discount: num.pipe(z.number().nonnegative()).optional(),
  selectedTier: z.enum(["minimo", "recomendado", "premium"]).optional(),
  // Prazo solicitado em dias (§12.2) — compara com o prazo mínimo técnico do
  // serviço; abaixo dele → "sujeito à análise de disponibilidade".
  requestedDays: num.pipe(z.number().int().nonnegative()).optional(),
  // Gestão de tráfego (§13) — opcional.
  traffic: z
    .object({
      modalidade: z.enum(["fixa", "hibrida"]),
      mediaInvestment: num.pipe(z.number().nonnegative()).optional(),
      managementPercent: num.pipe(z.number().min(0).max(1)).optional(),
      mediaCeiling: num.pipe(z.number().nonnegative()).optional(),
      performanceBonus: num.pipe(z.number().nonnegative()).optional(),
    })
    .optional(),
});

export type SimulationInput = z.infer<typeof simulationSchema>;

export interface SimulationResult extends QuoteResult {
  clientName: string | null;
  serviceName: string | null;
  /** Resultado da gestão de tráfego (§13), quando a modalidade foi informada. */
  traffic: TrafficResult | null;
  /** Validação de prazo/SLA (§12.2). */
  deadline: {
    requestedDays: number | null;
    minimumDeliveryDays: number | null;
    /** Prazo abaixo do mínimo técnico → sujeito à análise. */
    tooShort: boolean;
    /** SLA selecionado exige aprovação admin (ex.: crítico). */
    slaRequiresApproval: boolean;
  };
  /** Rótulos do contexto resolvido, para exibir no resultado. */
  context: {
    areaName: string | null;
    complexityName: string | null;
    slaName: string | null;
    paymentName: string | null;
    baseCostPerHour: number;
  };
}

/** Taxa financeira efetiva conforme a política da forma de pagamento (§18). */
function effectiveFee(feePct: number, policy: string): number {
  if (policy === "ABSORB") return 0;
  if (policy === "PARTIAL") return feePct / 2;
  return feePct; // PASS_ON
}

export async function simulate(
  input: SimulationInput,
): Promise<SimulationResult> {
  const [settings, cost] = await Promise.all([
    getPricingSettings(),
    computeCostPerHour(),
  ]);

  if (cost.baseCostPerHour == null || cost.baseCostPerHour <= 0) {
    throw new BadRequestError(
      "Sem custo por hora calculado. Cadastre as despesas compartilhadas e as " +
        "horas produtivas em Configurações → Precificação.",
    );
  }

  // Se veio um serviço, herda os defaults (horas/área/complexidade/SLA/custos).
  let service: {
    name: string;
    defaultHours: number | null;
    technicalAreaId: string | null;
    complexityId: string | null;
    slaId: string | null;
    directCosts: number | null;
    minimumDeliveryDays: number | null;
  } | null = null;
  if (input.serviceId) {
    const s = await prisma.service.findFirst({
      where: { id: input.serviceId, tenantId: TENANT_ID, deletedAt: null },
      select: {
        name: true,
        defaultHours: true,
        technicalAreaId: true,
        complexityId: true,
        slaId: true,
        directCosts: true,
        minimumDeliveryDays: true,
      },
    });
    if (!s) throw new BadRequestError("Serviço não encontrado.");
    service = {
      name: s.name,
      defaultHours: s.defaultHours ? Number(s.defaultHours) : null,
      technicalAreaId: s.technicalAreaId,
      complexityId: s.complexityId,
      slaId: s.slaId,
      directCosts: s.directCosts ? Number(s.directCosts) : null,
      minimumDeliveryDays: s.minimumDeliveryDays,
    };
  }

  const hours = input.hours ?? service?.defaultHours ?? 0;
  if (hours <= 0) {
    throw new BadRequestError(
      "Informe as horas estimadas (o serviço não tem horas padrão).",
    );
  }

  const technicalAreaId =
    input.technicalAreaId ?? service?.technicalAreaId ?? undefined;
  const complexityId = input.complexityId ?? service?.complexityId ?? undefined;
  const slaId = input.slaId ?? service?.slaId ?? undefined;
  const directCosts = input.directCosts ?? service?.directCosts ?? 0;

  const [area, complexity, sla, payment, client] = await Promise.all([
    technicalAreaId
      ? prisma.technicalArea.findFirst({
          where: { id: technicalAreaId, tenantId: TENANT_ID, deletedAt: null },
          select: { name: true, technicalFactor: true },
        })
      : null,
    complexityId
      ? prisma.complexityProfile.findFirst({
          where: { id: complexityId, tenantId: TENANT_ID, deletedAt: null },
          select: { name: true, multiplier: true },
        })
      : null,
    slaId
      ? prisma.slaProfile.findFirst({
          where: { id: slaId, tenantId: TENANT_ID, deletedAt: null },
          select: { name: true, additionalPct: true, requiresApproval: true },
        })
      : null,
    input.paymentMethodId
      ? prisma.paymentMethod.findFirst({
          where: {
            id: input.paymentMethodId,
            tenantId: TENANT_ID,
            deletedAt: null,
          },
          select: { name: true, feePercentage: true, feePolicy: true },
        })
      : null,
    input.clientId
      ? prisma.client.findFirst({
          where: { id: input.clientId, tenantId: TENANT_ID, deletedAt: null },
          select: { companyName: true },
        })
      : null,
  ]);

  const ctx: QuoteContext = {
    baseCostPerHour: cost.baseCostPerHour,
    areaFactor: area ? Number(area.technicalFactor) : 1,
    complexityMultiplier: complexity ? Number(complexity.multiplier) : 1,
    slaPct: sla ? Number(sla.additionalPct) : 0,
    financialFee: payment
      ? effectiveFee(Number(payment.feePercentage), payment.feePolicy)
      : 0,
    operationalReserve: settings.operationalReserve,
    defaultMargin: settings.defaultMargin,
    minimumMargin: settings.minimumMargin,
    taxRate: settings.defaultTaxRate,
    commission: settings.defaultCommission,
    roundingRule: settings.roundingRule,
  };

  const result = computeQuote(ctx, {
    hours,
    directCosts,
    thirdPartyCosts: input.thirdPartyCosts,
    discount: input.discount,
    selectedTier: (input.selectedTier ?? "recomendado") as PriceTier,
  });

  // Gestão de tráfego (§13), quando informada.
  const traffic = input.traffic ? computeTraffic(result, input.traffic) : null;

  // Validação de prazo/SLA (§12.2).
  const minimumDeliveryDays = service?.minimumDeliveryDays ?? null;
  const requestedDays = input.requestedDays ?? null;
  const tooShort =
    requestedDays != null &&
    minimumDeliveryDays != null &&
    requestedDays < minimumDeliveryDays;
  const slaRequiresApproval = sla?.requiresApproval ?? false;

  return {
    ...result,
    // Prazo/SLA fora do permitido também exige aprovação (mesmo mecanismo do
    // desconto que fura a margem) — §12.2 "administrador deverá aprovar".
    requiresApproval:
      result.requiresApproval || slaRequiresApproval || tooShort,
    clientName: client?.companyName ?? null,
    serviceName: service?.name ?? null,
    traffic,
    deadline: {
      requestedDays,
      minimumDeliveryDays,
      tooShort,
      slaRequiresApproval,
    },
    context: {
      areaName: area?.name ?? null,
      complexityName: complexity?.name ?? null,
      slaName: sla?.name ?? null,
      paymentName: payment?.name ?? null,
      baseCostPerHour: cost.baseCostPerHour,
    },
  };
}
