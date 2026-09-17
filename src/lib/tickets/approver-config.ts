/**
 * Quem aprova ticket num espaço, e em quanto tempo.
 *
 * O aprovador é um E-MAIL, não um `User`: quem autoriza gasto muitas vezes é
 * alguém do cliente, sem conta no painel. É o mesmo endereço que já recebe o
 * link de decisão hoje — esta configuração só passa a dizer QUEM, em vez de
 * usar o solicitante por omissão.
 *
 * Escrita restrita ao dono da conta ou ao Master: a rota usa
 * `requireTenantAdmin`, e este módulo nunca decide permissão sozinho.
 */

import { prisma } from "@/lib/prisma";
import { BadRequestError } from "@/lib/api";
import type { BusinessWindow } from "./approval-deadline";

export interface ApproverConfigDTO {
  space: string;
  primaryEmail: string;
  primaryName: string | null;
  secondaryEmail: string | null;
  secondaryName: string | null;
  responseDeadlineHours: number;
  countBusinessHoursOnly: boolean;
  businessDays: number[];
  businessStart: string;
  businessEnd: string;
  timezone: string;
}

/** A janela, no formato que `approval-deadline` consome. */
export function businessWindowOf(cfg: ApproverConfigDTO): BusinessWindow {
  return {
    businessDays: cfg.businessDays,
    businessStart: cfg.businessStart,
    businessEnd: cfg.businessEnd,
    timezone: cfg.timezone,
    countBusinessHoursOnly: cfg.countBusinessHoursOnly,
  };
}

/**
 * Configuração do espaço, ou `null` quando ninguém configurou.
 *
 * Nulo NÃO é erro: um espaço sem aprovador cadastrado mantém o comportamento
 * anterior (o pedido vai ao solicitante). Inventar um aprovador padrão aqui
 * mandaria e-mail de autorização de gasto para quem nunca foi indicado.
 */
export async function getApproverConfig(
  tenantId: string,
  space: string,
): Promise<ApproverConfigDTO | null> {
  const row = await prisma.ticketApproverConfig.findUnique({
    where: { tenantId_space: { tenantId, space } },
  });
  if (!row) return null;
  return {
    space: row.space,
    primaryEmail: row.primaryEmail,
    primaryName: row.primaryName,
    secondaryEmail: row.secondaryEmail,
    secondaryName: row.secondaryName,
    responseDeadlineHours: row.responseDeadlineHours,
    countBusinessHoursOnly: row.countBusinessHoursOnly,
    businessDays: row.businessDays,
    businessStart: row.businessStart,
    businessEnd: row.businessEnd,
    timezone: row.timezone,
  };
}

export interface ApproverConfigInput {
  primaryEmail: string;
  primaryName?: string | null;
  secondaryEmail?: string | null;
  secondaryName?: string | null;
  responseDeadlineHours?: number;
  countBusinessHoursOnly?: boolean;
  businessDays?: number[];
  businessStart?: string;
  businessEnd?: string;
  timezone?: string;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Recusa o que não faz sentido ANTES de gravar.
 *
 * As três regras existem porque cada uma, passando, produziria um prazo que
 * ninguém consegue cumprir ou um encaminhamento para o lugar errado.
 */
export function validateApproverConfig(input: ApproverConfigInput): void {
  const principal = input.primaryEmail?.trim().toLowerCase();
  const secundario = input.secondaryEmail?.trim().toLowerCase() || null;

  if (!principal || !principal.includes("@")) {
    throw new BadRequestError("Informe o e-mail do aprovador principal.");
  }
  // Mesmo endereço nos dois significa que o encaminhamento não encaminha
  // nada — a pessoa que não respondeu receberia de novo.
  if (secundario && secundario === principal) {
    throw new BadRequestError(
      "O aprovador secundário precisa ser diferente do principal.",
    );
  }
  if (secundario && !secundario.includes("@")) {
    throw new BadRequestError("E-mail do aprovador secundário inválido.");
  }

  const horas = input.responseDeadlineHours ?? 48;
  if (!Number.isInteger(horas) || horas < 1 || horas > 720) {
    throw new BadRequestError("O prazo deve estar entre 1 e 720 horas.");
  }

  if (input.businessStart && !HHMM.test(input.businessStart)) {
    throw new BadRequestError("Horário de início inválido (use HH:MM).");
  }
  if (input.businessEnd && !HHMM.test(input.businessEnd)) {
    throw new BadRequestError("Horário de término inválido (use HH:MM).");
  }
  if (
    input.businessStart &&
    input.businessEnd &&
    input.businessStart >= input.businessEnd
  ) {
    throw new BadRequestError("O término deve ser depois do início.");
  }
  if (input.businessDays) {
    const invalido = input.businessDays.some(
      (d) => !Number.isInteger(d) || d < 0 || d > 6,
    );
    if (invalido) throw new BadRequestError("Dia da semana inválido.");
    // Contar horas úteis sem nenhum dia útil nunca terminaria. O cálculo cai
    // para horas corridas, mas é melhor recusar aqui, onde dá para explicar.
    if (
      input.businessDays.length === 0 &&
      input.countBusinessHoursOnly !== false
    ) {
      throw new BadRequestError(
        "Selecione ao menos um dia de atendimento, ou passe a contar horas corridas.",
      );
    }
  }
}

/** Grava (cria ou atualiza) a configuração do espaço. */
export async function saveApproverConfig(
  tenantId: string,
  space: string,
  input: ApproverConfigInput,
  updatedById?: string,
): Promise<ApproverConfigDTO> {
  validateApproverConfig(input);

  const data = {
    primaryEmail: input.primaryEmail.trim().toLowerCase(),
    primaryName: input.primaryName?.trim() || null,
    secondaryEmail: input.secondaryEmail?.trim().toLowerCase() || null,
    secondaryName: input.secondaryName?.trim() || null,
    ...(input.responseDeadlineHours != null
      ? { responseDeadlineHours: input.responseDeadlineHours }
      : {}),
    ...(input.countBusinessHoursOnly != null
      ? { countBusinessHoursOnly: input.countBusinessHoursOnly }
      : {}),
    ...(input.businessDays ? { businessDays: input.businessDays } : {}),
    ...(input.businessStart ? { businessStart: input.businessStart } : {}),
    ...(input.businessEnd ? { businessEnd: input.businessEnd } : {}),
    ...(input.timezone ? { timezone: input.timezone } : {}),
    updatedById: updatedById ?? null,
  };

  const row = await prisma.ticketApproverConfig.upsert({
    where: { tenantId_space: { tenantId, space } },
    create: { tenantId, space, ...data },
    update: data,
  });
  return (await getApproverConfig(row.tenantId, row.space))!;
}
