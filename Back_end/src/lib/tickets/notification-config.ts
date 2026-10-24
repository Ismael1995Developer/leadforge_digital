/**
 * Para onde vai o aviso de "novo chamado".
 *
 * É configuração SEPARADA da dos aprovadores, e a separação não é estética:
 * quem recebe o aviso de abertura é quem vai TRIAR (equipe interna), enquanto
 * o aprovador é quem AUTORIZA gasto (frequentemente alguém do cliente). Um
 * mesmo campo para os dois mandaria pedido de autorização à equipe ou o
 * chamado do cliente ao aprovador.
 *
 * Escrita restrita ao dono da conta ou ao Master: a rota usa
 * `requireTenantAdmin`, e este módulo nunca decide permissão sozinho.
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api";
import { getEmailConfig } from "@backend/lib/email/config";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import type { TicketFormConfig } from "./form-config";

export interface TicketNotificationConfigDTO {
  space: string;
  /** Nulo = vale o padrão do espaço. */
  newTicketEmail: string | null;
}

/** Um endereço só, sem espaço/vírgula/ponto-e-vírgula — ver `validateNewTicketEmail`. */
const EMAIL_SHAPE = /^[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[^\s@,;<>()"']+$/;
const MAX_EMAIL_LENGTH = 254;

/**
 * Normaliza e valida o endereço, ou devolve `null` quando a pessoa está
 * LIMPANDO o campo (voltar ao padrão do espaço).
 *
 * Recusa lista de endereços de propósito: "a@x.com, b@y.com" numa caixa que
 * o resto do sistema trata como UM destinatário viraria um cabeçalho `To`
 * com endereços que ninguém conferiu, e newline num endereço é o caminho
 * clássico de injeção de cabeçalho de e-mail.
 */
export function validateNewTicketEmail(
  raw: string | null | undefined,
): string | null {
  const value = raw?.trim().toLowerCase() ?? "";
  if (!value) return null;
  if (value.length > MAX_EMAIL_LENGTH || !EMAIL_SHAPE.test(value)) {
    throw new BadRequestError(
      "Informe um único e-mail válido para receber os novos chamados.",
    );
  }
  return value;
}

/**
 * Configuração do espaço, ou `null` quando ninguém configurou.
 *
 * Nulo NÃO é erro: o espaço mantém o comportamento anterior. Inventar um
 * destinatário aqui mandaria chamado de cliente para quem nunca foi indicado.
 */
export async function getTicketNotificationConfig(
  tenantId: string,
  space: string,
): Promise<TicketNotificationConfigDTO | null> {
  const row = await prisma.ticketNotificationConfig.findUnique({
    where: { tenantId_space: { tenantId, space } },
  });
  if (!row) return null;
  return { space: row.space, newTicketEmail: row.newTicketEmail };
}

/** Grava (cria, atualiza ou limpa) o e-mail de abertura do espaço. */
export async function saveTicketNotificationConfig(
  tenantId: string,
  space: string,
  input: { newTicketEmail?: string | null },
  updatedById?: string,
): Promise<TicketNotificationConfigDTO> {
  const newTicketEmail = validateNewTicketEmail(input.newTicketEmail);
  const row = await prisma.ticketNotificationConfig.upsert({
    where: { tenantId_space: { tenantId, space } },
    create: {
      tenantId,
      space,
      newTicketEmail,
      updatedById: updatedById ?? null,
    },
    update: { newTicketEmail, updatedById: updatedById ?? null },
  });
  return { space: row.space, newTicketEmail: row.newTicketEmail };
}

export type OpeningRecipientSource =
  | "CONFIG"
  | "SPACE_DEFAULT"
  | "SMTP_SENDER"
  | "NONE";

export interface OpeningRecipients {
  to: string[];
  source: OpeningRecipientSource;
}

/**
 * Quem recebe o aviso de abertura, na ordem:
 *
 * 1. o e-mail cadastrado em Configurações → Tickets — a escolha explícita do
 *    dono DESTE tenant. Vale para qualquer tenant;
 * 2. o padrão do espaço (`notifyEmails` do formulário) e, por fim, o
 *    remetente do SMTP — o que valia antes desta configuração existir.
 *
 * O passo 2 só vale para o tenant PADRÃO da instalação. Esses dois endereços
 * pertencem a quem OPERA a plataforma: `notifyEmails` é fixo no código, por
 * espaço, e o remetente do SMTP é global. Antes do multi-tenant todo chamado
 * era do tenant padrão, então mandar para eles era mandar para a própria
 * equipe — comprovadamente seguro. Para QUALQUER outro tenant seria enviar
 * protocolo, título, nome, endereço e descrição de um cliente à caixa de outra
 * organização. Nesse caso não há fallback: o resultado é `NONE`, a entrega
 * fica `SKIPPED` sem enviar nada, e o dono do tenant destrava cadastrando o
 * próprio e-mail (o reenvio então funciona).
 */
export async function resolveOpeningRecipients(
  tenantId: string,
  space: string,
  form: TicketFormConfig | null,
): Promise<OpeningRecipients> {
  const config = await getTicketNotificationConfig(tenantId, space);
  if (config?.newTicketEmail) {
    return { to: [config.newTicketEmail], source: "CONFIG" };
  }

  // Sem cadastro próprio, o legado só vale onde é comprovadamente seguro.
  if (tenantId !== getDefaultTenantId()) {
    return { to: [], source: "NONE" };
  }

  if (form?.notifyEmails.length) {
    return { to: [...form.notifyEmails], source: "SPACE_DEFAULT" };
  }
  try {
    const remetente = getEmailConfig().from.address;
    if (remetente) return { to: [remetente], source: "SMTP_SENDER" };
  } catch {
    // SMTP sem credenciais: não há de onde tirar um endereço.
  }
  return { to: [], source: "NONE" };
}
