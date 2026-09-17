/**
 * Repositório do módulo LeadForge Precifica (Fase 1 — fundação financeira).
 * PostgreSQL via Prisma. Parâmetros de precificação são POR ESPAÇO (ajuste
 * 2026-07-22): cada aba é um sistema independente — parâmetros, custo por
 * hora e preços de um espaço não interferem nos dos outros.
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
import { getActiveSpaceId } from "@/lib/spaces/server";
import { DEFAULT_SPACE } from "@/lib/spaces/config";
import { type PricingSettingsDTO, type CostPerHourDTO } from "./types";
import type { PricingSettingsInput } from "./validation";

import { resolvePricingTenantId } from "./tenant";

/**
 * Tenant das consultas de precificação.
 *
 * Presente = quem chamou está FORA de uma requisição do painel (cron, rota de
 * máquina, recálculo em lote) e declarou o alvo. Ausente = resolve da sessão e
 * confere o vínculo no banco. Mesmo par de portas de `precifica/tenant.ts`;
 * aqui só se escolhe qual delas vale nesta chamada.
 */
async function activePricingTenant(tenantOverride?: string): Promise<string> {
  return tenantOverride ?? (await resolvePricingTenantId());
}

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
  roundingMode: "MULT_10",
  roundingRule: 10, // legado — substituído por roundingMode
};

/**
 * `{ campo: valor }` quando veio no payload, `{}` quando não veio — para
 * compor um `update` parcial sem repetir o ternário dez vezes.
 */
function optional<K extends keyof PricingSettingsInput>(
  key: K,
  input: PricingSettingsInput,
): Partial<Record<K, NonNullable<PricingSettingsInput[K]>>> {
  const value = input[key];
  return value == null
    ? {}
    : ({ [key]: value } as Record<K, NonNullable<PricingSettingsInput[K]>>);
}

/**
 * O DTO é `Omit<PricingSettings, ...campos Decimal/Date>` + os mesmos campos
 * já convertidos, então o spread cobre TODO campo escalar — inclusive os que
 * vierem depois. Só os convertidos precisam de linha própria; esquecer um
 * campo novo aqui virou impossível em vez de virar bug silencioso.
 */
function toSettingsDTO(s: PricingSettings): PricingSettingsDTO {
  return {
    ...s,
    productiveHoursMonth: dec(s.productiveHoursMonth),
    defaultMargin: dec(s.defaultMargin),
    minimumMargin: dec(s.minimumMargin),
    operationalReserve: dec(s.operationalReserve),
    defaultTaxRate: dec(s.defaultTaxRate),
    defaultCommission: dec(s.defaultCommission),
    updatedAt: s.updatedAt.toISOString(),
  };
}

/**
 * Espaço dono dos parâmetros/custo: o espaço ativo do painel (ou o
 * `spaceOverride` explícito — usado por cron/execuções fora do request do
 * painel). Cada aba é um sistema independente (ajuste 2026-07-22) — uma não
 * interfere na outra. A aba de finanças pessoais não precifica; cai no
 * espaço padrão por segurança.
 */
async function activePricingSpace(spaceOverride?: string): Promise<string> {
  const active = spaceOverride ?? (await getActiveSpaceId());
  return active === PERSONAL_SPACE ? DEFAULT_SPACE : active;
}

/** Lê os parâmetros do espaço ativo, criando com defaults se não existir. */
export async function getPricingSettings(
  spaceOverride?: string,
  tenantOverride?: string,
): Promise<PricingSettingsDTO> {
  const space = await activePricingSpace(spaceOverride);
  const tenantId = await activePricingTenant(tenantOverride);
  const existing = await prisma.pricingSettings.findUnique({
    where: { tenantId_space: { tenantId, space } },
  });
  if (existing) return toSettingsDTO(existing);
  const created = await prisma.pricingSettings.create({
    data: { tenantId, space, ...DEFAULT_SETTINGS },
  });
  return toSettingsDTO(created);
}

export async function updatePricingSettings(
  input: PricingSettingsInput,
  userId?: string,
): Promise<PricingSettingsDTO> {
  // Duas telas gravam aqui, cada uma dona de METADE dos campos (ver
  // `pricingSettingsSchema`). Campo ausente significa "não mexi nisto", então
  // as regras que cruzam campos têm que julgar o resultado FINAL — o que veio
  // no payload sobre o que já está salvo. Julgar o payload cru deixaria a
  // checagem passar com `undefined` e ela viraria letra morta.
  const atual = await getPricingSettings();
  const final = {
    defaultMargin: input.defaultMargin ?? atual.defaultMargin,
    minimumMargin: input.minimumMargin ?? atual.minimumMargin,
    defaultTaxRate: input.defaultTaxRate ?? atual.defaultTaxRate,
    defaultCommission: input.defaultCommission ?? atual.defaultCommission,
    planningDefaultMinutes:
      input.planningDefaultMinutes ?? atual.planningDefaultMinutes,
    planningMaxMinutes: input.planningMaxMinutes ?? atual.planningMaxMinutes,
  };

  const pctSum =
    final.defaultMargin + final.defaultTaxRate + final.defaultCommission;
  if (pctSum >= 1) {
    throw new BadRequestError(
      "A soma de margem, impostos e comissão não pode chegar a 100%.",
    );
  }
  if (final.minimumMargin > final.defaultMargin) {
    throw new BadRequestError(
      "A margem mínima não pode ser maior que a margem padrão.",
    );
  }
  if (
    final.planningDefaultMinutes != null &&
    final.planningMaxMinutes != null &&
    final.planningDefaultMinutes > final.planningMaxMinutes
  ) {
    throw new BadRequestError(
      "As horas padrão de planejamento não podem passar do máximo permitido.",
    );
  }

  // Cada campo da operação de Tickets/Projetos só é gravado quando VEM no
  // payload — mesma regra já usada em `roundingMode`. A tela de parâmetros de
  // preço não os envia, e um `?? default` aqui faria salvar preço resetar a
  // configuração de SLA e garantia silenciosamente.
  const operational = {
    ...optional("ticketOpenExposureLimitCents", input),
    ...optional("ticketTriageSlaHours", input),
    ...optional("ticketTriagePresetHours", input),
    ...optional("ticketEstimatePresetMinutes", input),
    ...optional("taskEstimateMaxMinutes", input),
    ...optional("planningDefaultMinutes", input),
    ...optional("planningMaxMinutes", input),
    ...optional("planningPresetMinutes", input),
    ...optional("betaReserveDefaultMinutes", input),
    ...optional("betaReservePresetMinutes", input),
    ...optional("warrantyDefaultDays", input),
    ...optional("warrantyPresetDays", input),
  };

  // Os campos de preço seguem a MESMA regra dos de operação: só são gravados
  // quando vêm. Sem isso, salvar a aba Operação zeraria margem e impostos.
  const pricing = {
    ...optional("productiveHoursMonth", input),
    ...optional("defaultMargin", input),
    ...optional("minimumMargin", input),
    ...optional("operationalReserve", input),
    ...optional("defaultTaxRate", input),
    ...optional("defaultCommission", input),
  };

  const data = {
    ...pricing,
    // roundingMode só é gravado quando vem no payload — não sobrescreve a
    // escolha salva quando um cliente antigo envia apenas roundingRule.
    ...(input.roundingMode ? { roundingMode: input.roundingMode } : {}),
    // `?? DEFAULT` aqui reescrevia o valor salvo toda vez que o payload
    // omitia o campo — a aba Operação nunca o envia. Mesma regra dos demais.
    ...optional("roundingRule", input),
    ...operational,
    updatedById: userId ?? null,
  };
  const space = await activePricingSpace();
  // Gravação de parâmetro sempre nasce do painel (rota `requireTenantAdmin`),
  // então o tenant vem da sessão e é conferido no banco.
  const tenantId = await activePricingTenant();
  const saved = await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId, space } },
    create: { tenantId, space, ...data },
    where: { tenantId_space: { tenantId: TENANT_ID, space } },
    // `getPricingSettings` acima já garante a linha, então este `create` é
    // um caminho de corrida (linha apagada no meio). Os defaults entram por
    // baixo do payload para que um payload parcial nunca vire coluna vazia.
    create: { tenantId: TENANT_ID, space, ...DEFAULT_SETTINGS, ...data },
    update: data,
  });
  return toSettingsDTO(saved);
}

// ============================ Custo por hora (lê do Financeiro) ============================

/**
 * Custo operacional mensal = gasto recorrente ANUAL ÷ 12 (ajuste 2026-07-22):
 * soma as OCORRÊNCIAS das faturas PAYABLE recorrentes do Financeiro que
 * representam despesa da EMPRESA (sem `clientId` — não é custo de um
 * projeto/cliente específico), com vencimento no ano corrente (jan–dez,
 * incluindo as futuras já materializadas), e divide por 12. Custo-base/hora =
 * custo operacional ÷ horas produtivas (§6).
 *
 * Só o ESPAÇO ATIVO conta (ajuste 2026-07-22, pedido do usuário): a
 * precificação da LeadForge Digital não deve absorver despesas do solar/
 * myfamily. Se a aba ativa for a de finanças pessoais (que não precifica),
 * cai no espaço padrão para não somar despesa pessoal como custo da empresa.
 *
 * Usar as ocorrências reais lançadas (em vez de mensalizar a ocorrência atual
 * de cada série pela cadência declarada) torna o número imune a dado
 * incompleto: uma renovação anual entra 1x no ano (≡ valor ÷ 12) mesmo se a
 * cadência não foi marcada como anual, e séries antigas sem
 * `recurringGroupId` não contam em duplicata. Recalculado a cada leitura —
 * qualquer alteração no Financeiro reflete aqui na hora.
 */
export async function computeCostPerHour(
  spaceOverride?: string,
  tenantOverride?: string,
): Promise<CostPerHourDTO> {
  const now = new Date();
  const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const nextYearStart = new Date(Date.UTC(now.getUTCFullYear() + 1, 0, 1));

  const space = await activePricingSpace(spaceOverride);
  const tenantId = await activePricingTenant(tenantOverride);

  const [settings, payables] = await Promise.all([
    getPricingSettings(spaceOverride, tenantId),
    prisma.invoice.findMany({
      where: {
        tenantId,
        type: "PAYABLE",
        recurring: true,
        clientId: null,
        space,
        status: { not: "CANCELLED" },
        deletedAt: null,
        dueDate: { gte: yearStart, lt: nextYearStart },
      },
      select: { id: true, amount: true, recurringGroupId: true },
    }),
  ]);

  const yearTotal = payables.reduce((sum, p) => sum + dec(p.amount), 0);
  const monthlyOperationalCost = yearTotal / 12;
  // Séries únicas (não ocorrências) — ocorrências da mesma despesa recorrente
  // compartilham o recurringGroupId; sem grupo (legado), cada linha conta 1.
  const seriesCount = new Set(payables.map((p) => p.recurringGroupId ?? p.id))
    .size;
  const hours = settings.productiveHoursMonth;
  const baseCostPerHour = hours > 0 ? monthlyOperationalCost / hours : null;

  return {
    monthlyOperationalCost,
    productiveHoursMonth: hours,
    baseCostPerHour,
    sharedExpenseCount: seriesCount,
  };
}
