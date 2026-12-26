/**
 * Trilha do fluxo comercial (proposta → contrato → cobrança).
 *
 * As três entidades são atualizadas por caminhos independentes — link público
 * do cliente, painel, cron e webhook do gateway de pagamento — então não havia
 * como reconstruir depois por que uma cobrança foi (ou não foi) emitida. Este
 * log append-only é essa resposta.
 *
 * Registrar um evento NUNCA pode derrubar a operação que o originou: um cliente
 * que acabou de assinar não pode receber erro porque o log falhou. Por isso
 * `logCommercialEvent` engole a própria falha (e a reporta no console).
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

/**
 * Eventos do fluxo. Gravado como String no banco (novos eventos não pedem
 * migration), mas tipado aqui para não virar texto solto no código.
 */
export type CommercialEventType =
  // Negócio (CRM Fase 1 — timeline do negócio, aba "Histórico")
  | "deal.created"
  | "deal.stage_changed"
  // Lead de Prospecção convertido em cliente de Aquisição Digital (pacote escolhido).
  | "deal.converted_to_acquisition"
  // Self-service (PR 4E): intenção de compra, Invoice do checkout, abandono,
  // falha e direito (entitlement) concedido na ativação.
  | "checkout.started"
  | "checkout.invoice_created"
  | "checkout.abandoned"
  | "checkout.failed"
  // CRM "SaaS Gestão" (Feature-018.2): o sincronizador organização→negócio falhou.
  // Nunca derruba a provisão nem a cobrança; fica na trilha para reprocesso.
  | "saas.crm_sync_failed"
  // Oferta SaaS (Feature-018.4): nova versão publicada pelo Master. Só a trilha;
  // publicar é inerte (não libera nem migra ninguém).
  | "saas.offer_published"
  | "saas.offer_initial_created"
  | "saas.signup_access_changed"
  | "saas.announcement_changed"
  | "saas.churn_risk_alert_failed"
  | "saas.referral_conversion_failed"
  | "saas.growth_program_updated"
  | "saas.affiliate_commission_paid"
  | "saas.affiliate_demo_granted"
  | "saas.affiliate_demo_revoked"
  | "saas.affiliate_demo_used"
  | "saas.coupon_changed"
  | "saas.agreement_changed"
  | "saas.agreement_mail_failed"
  | "saas.onboarding_step_changed"
  | "saas.broadcast_changed"
  | "saas.survey_changed"
  | "saas.waitlist_changed"
  | "saas.trial_policy_changed"
  | "saas.exemption_changed"
  | "saas.loyalty_changed"
  | "saas.recovery_changed"
  // Ponte com o Legispro (Feature-024.9): escritório criado/sincronizado ou falha.
  | "saas.legispro_sync"
  | "saas.legispro_owner_entry"
  // Motor de direitos em modo sombra (Feature-017.3): operação de tenant SaaS
  // que SERIA negada. Só campos permitidos (`toShadowRecord`).
  | "saas.entitlement_shadow"
  | "acquisition.entitlement_granted"
  | "deal.assignee_changed"
  | "deal.temperature_changed"
  | "deal.value_changed"
  | "deal.contact_linked"
  // Vinculação automática negócio↔contato por WhatsApp (`crm/contacts/identity.ts`),
  // quando o telefone já pertencia a um contato de OUTRA empresa (ou a mais
  // de um contato) — a associação foi recusada por segurança, um contato
  // novo foi criado no lugar, e o negócio precisa de revisão manual pra
  // confirmar se os dois contatos são de fato pessoas diferentes.
  | "deal.contact_identity_conflict"
  | "deal.objection_changed"
  | "deal.whatsapp_sent"
  | "deal.email_sent"
  | "deal.proposal_generated"
  | "deal.followup_completed"
  | "deal.client_activated"
  | "deal.won_missing_client"
  // Diagnóstico comercial progressivo (PR 4) — só nos 2 marcos, nunca por campo.
  | "deal.diagnosis_started"
  | "deal.diagnosis_completed"
  // Qualificação comercial (PR 5) — só ao concluir (entrar em Negociação),
  // nunca "started": entrar no stage já é anunciado por deal.stage_changed.
  | "deal.qualification_completed"
  // PR 8 (Rejeição/Expiração/Renegociação) — reset da janela de recuperação
  // de 7 dias por um sinal real (nova Proposal criada, follow-up concluído)
  // enquanto o Deal está em renegociação. A ENTRADA em renegociação e a
  // saída pra "Perdido" (manual ou automática) continuam só
  // `deal.stage_changed` (mesmo padrão já usado por toda troca de etapa) —
  // este tipo é só pro reset em si, que não é uma troca de etapa.
  | "deal.recovery_window_reset"
  // Proposta
  | "proposal.sent"
  | "proposal.registration_email_failed"
  | "proposal.registration_completed"
  // Revisão final PR #266/#267 (blocker "diferenciar email de send
  // não-email"): marcador transacional — "o 1º e-mail desta Proposal foi
  // de fato aceito pelo SMTP". Gravado DENTRO da mesma transação do envio
  // (nunca via `logCommercialEvent` pós-commit) porque `sendProposalByEmail`
  // usa a EXISTÊNCIA deste evento pra decidir, sob o lock, se uma Proposal
  // já SENT/VIEWED (por QUALQUER canal — link público, WhatsApp, machine/
  // N8N, `/enviar` cru) já teve e-mail de verdade ou não. Sem isso, `status`
  // sozinho não basta: `status === "SENT"` não diz se foi por e-mail.
  | "proposal.email_sent"
  // PR 7 (envio por e-mail) — só pro REENVIO explícito: quando um e-mail já
  // foi confirmado antes (`proposal.email_sent` existe) e um novo e-mail é
  // disparado depois. Nunca repete a transição de status.
  | "proposal.email_resent"
  | "proposal.accepted"
  | "proposal.rejected"
  // Hotfix finalíssimo PR 8 (retry pós-#277): marcador transacional — "o
  // claim SENT/VIEWED→EXPIRED desta Proposal foi feito pelo protocolo NOVO
  // de expiração". Gravado DENTRO da MESMA transação do claim (nunca via
  // `logCommercialEvent` pós-commit, mesmo espírito de `proposal.email_
  // sent`) — se o claim commitou por este caminho, este evento também
  // existe; se a transação falhar, nenhum dos dois existe. `expireProposalById`
  // usa a EXISTÊNCIA deste evento (nunca `proposal.expired` sozinho) pra
  // decidir se uma Proposal já EXPIRED com efeitos pendentes pode retomar o
  // reparo com segurança (protocolo novo, sempre idempotente) ou se é
  // legado ambíguo das migrations anteriores (nunca reprocessado sozinho).
  | "proposal.expiration_processing_started"
  | "proposal.expired"
  | "proposal.cancelled"
  | "proposal.completed"
  | "proposal.followups_created"
  | "proposal.followups_cancelled"
  // Contrato
  | "contract.generation_blocked"
  | "contract.generated"
  | "contract.sent"
  | "contract.send_failed"
  | "contract.signed"
  | "contract.client_activated"
  | "contract.cancelled"
  | "contract.expired"
  // Cliente — 1ª ativação comercial (boas-vindas). Sem migration: type string.
  | "client.welcome_sent"
  | "client.welcome_skipped"
  | "client.welcome_failed"
  // Ciclo de vida do cliente SaaS (PR 4A, lib/ciclo-vida). `state_changed` é
  // gravado na MESMA transação da troca de etapa: uma por transição real.
  | "lifecycle.trial_started"
  | "lifecycle.state_changed"
  | "lifecycle.charge_created"
  | "lifecycle.email_failed"
  // Ação manual na Bolten (DEACTIVATE_PROJECT / REACTIVATE_PROJECT): a fila
  // é `BoltenProjectAction` (lib/bolten-acoes, PR 4B); estes eventos são só a
  // trilha no negócio — um ao abrir a ação, um se o sistema a cancelar por
  // ter ficado velha. Nenhuma chamada à Bolten.
  | "lifecycle.bolten_action_required"
  | "lifecycle.bolten_action_cancelled"
  | "lifecycle.bolten_action_applied"
  // Recorrência do cliente SaaS (PR 4C.1): série criada na 1ª cobrança paga e
  // cada fatura seguinte gerada pelo ciclo de vida.
  | "lifecycle.recurrence_series_created"
  | "lifecycle.recurrence_invoice_created"
  | "lifecycle.recurrence_invoice_cancelled"
  | "lifecycle.recurrence_cancelled"
  // Provider Framework (PR 5A, lib/provedores): trilha no negócio das operações
  // em providers externos (`ProviderOperation`). O tipo da operação vai em
  // `metadata.kind`; nunca há payload nem id completo de conta.
  | "provider.operation_requested"
  | "provider.operation_cancelled"
  | "provider.operation_applied"
  | "provider.operation_escalated"
  | "provider.outcome_unknown"
  // Apuração mensal do custo Bolten (PR 4D.2): competência fechada e conciliada.
  | "bolten.cost_competence_closed"
  | "bolten.cost_competence_reconciled"
  // Apuração mensal do custo dos demais providers (5B.2.3); o provider vai em
  // `metadata.provider`.
  | "provider.cost_competence_closed"
  | "provider.cost_competence_reconciled"
  // Destinatário principal funcional (Central Etapa 12) — sem PII de e-mail.
  | "client.functional_email_set"
  | "client.functional_email_cleared"
  // Cobrança
  | "billing.released"
  // FIX.12: cobrança inicial (setup/entrada) criada pelo aceite/assinatura.
  | "billing.initial_charge_created"
  | "billing.blocked"
  | "billing.emitted"
  | "billing.emission_failed"
  | "billing.cancelled"
  | "billing.cancel_failed"
  /** Recibo após liquidação — idempotência por invoiceId (Etapa 14). */
  | "billing.payment_confirmed_sent"
  /** Relatório mensal do fechamento enviado ao Client. Metadata: fechamento,
   * modo, situação, fila, pedido e destinatário MASCARADO — nunca o HTML. */
  | "billing.monthly_statement_sent"
  // Projetos (Etapa 13B) — avisos internos; metadata sem PII.
  | "project.review_requested"
  | "project.approved"
  | "project.stage_completed"
  | "project.review_skipped"
  | "project.email_failed"
  // PR9B (settlement unificado webhook × manual): a baixa manual usa o
  // MESMO claim condicional (PENDING → PAID) e a MESMA orquestração
  // pós-pagamento do webhook (`afterInvoiceSettled`, cobranca/repository.ts)
  // — mas precisa de um marcador PRÓPRIO na trilha (nunca reaproveitar
  // `billing.emitted`, que é sobre EMITIR a cobrança, não sobre confirmar o
  // pagamento). Nunca PII na mensagem/metadata (só ids + "manual").
  | "invoice.paid_manually"
  // Conflito de reconciliação: um Payment aprovado do gateway chegou depois
  // de uma baixa manual já ter marcado a Invoice PAID (paymentId ainda
  // null). O Payment fica registrado; a Invoice NUNCA é sobrescrita
  // silenciosamente — este evento é o registro explícito do conflito.
  | "payment.invoice_already_paid_manually"
  // Chamado (MyFamily Fase B) — a triagem decide faturabilidade, estimativa,
  // valor/hora congelado e necessidade de aprovação do solicitante: é fluxo
  // comercial, e por isso reaproveita esta trilha em vez de um model novo.
  // NUNCA PII na mensagem/metadata — só o código do chamado e valores.
  | "ticket.created"
  | "ticket.triaged"
  | "ticket.approval_requested"
  | "ticket.client_approved"
  | "ticket.client_rejected"
  // Aprovação configurável (Etapa 2B): adiamento com data e motivo, e o
  // encaminhamento ao segundo aprovador quando o principal não responde.
  | "ticket.client_deferred"
  | "ticket.approval_escalated"
  // Fase C1.2 — decisão do vínculo com projeto e a superação de um pedido
  // de aprovação que o vínculo tornou obsoleto (o valor antigo fica aqui).
  | "ticket.project_link_decided"
  | "ticket.approval_superseded"
  // Fila e SLA de início (2C, etapa 4) — o chamado passou a ter TODAS as
  // autorizações necessárias e entrou na fila, com o prazo congelado.
  | "ticket.queue_entered"
  // Entrou na fila, mas o prazo NÃO pôde ser calculado: o calendário da
  // empresa não tinha dia útil alcançável (feriados/exceções fechando tudo,
  // ou horário mal configurado). Registro explícito para alguém corrigir a
  // configuração — a entrada vale, o chamado fica sem SLA. É diferente de
  // "legado sem backfill" (D16), que nunca chega a entrar por gravação.
  | "ticket.queue_sla_unavailable"
  // Parecer da Task vinculada ao Ticket — não encerra a OS.
  | "ticket.execution_completed"
  | "project.created"
  | "project.planning_approval_requested"
  // Documentação do projeto ao concluir o Beta: o `generated` é o claim de
  // idempotência (um por conclusão do Beta); o `failed` registra a etapa que
  // não se completou (pdf, arquivo ou e-mail). Metadata só com ids.
  | "project.documentation_generated"
  | "project.documentation_failed"
  // Reclassificação de prioridade depois da entrada na fila (2C, etapa 5,
  // D9) — só admin, com motivo. De/para e o efeito no prazo (se algum) vão
  // no metadata; nunca PII.
  | "ticket.priority_changed"
  // Encerramento (2D) — um evento por transição do ciclo de confirmação,
  // gravado na MESMA transação da mudança. `cycle` no metadata identifica o
  // ciclo; nunca token, nunca e-mail do solicitante.
  | "ticket.closure_confirmation_requested"
  | "ticket.closure_superseded"
  | "ticket.requester_accepted"
  | "ticket.requester_contested"
  | "ticket.reopened"
  | "ticket.manager_decision"
  | "ticket.auto_closed"
  | "ticket.closed"
  // Feature-063: ação da equipe no monitoramento SIJ do LegisPro.
  | "ticket.legispro_monitoring"
  | "ticket.feedback_received"
  // Comunicação manual ao solicitante (2E). Metadata: modelo, situação da
  // entrega e id da fila — nunca o texto, o destinatário ou o payload.
  | "ticket.communication_sent"
  // Client do chamado definido ou trocado pela equipe (triagem ou card).
  // Metadata: só os ids de/para e a origem — nunca o nome da empresa.
  | "ticket.client_linked";

export interface CommercialEventInput {
  tenantId?: string;
  space: string;
  type: CommercialEventType;
  message: string;
  dealId?: string | null;
  proposalId?: string | null;
  contractId?: string | null;
  invoiceId?: string | null;
  ticketId?: string | null;
  metadata?: Prisma.InputJsonValue;
  userId?: string | null;
}

/**
 * Hotfix PR9D (item 5) — defesa central, NÃO sanitização mágica de texto:
 * só bloqueia chaves de `metadata` com nomes óbvios de PII (comparação
 * exata de chave, case-insensitive — nunca varre o CONTEÚDO de strings,
 * isso exigiria heurística de regex sobre texto livre, exatamente o que
 * este PR decidiu NÃO fazer). Rede de segurança pra um metadata futuro
 * escrito às pressas (`metadata: { email: ... }`), nunca um substituto
 * pra revisar o `message`/os campos passados em cada `logCommercialEvent`
 * novo — isso continua sendo responsabilidade de quem escreve o caller.
 */
const BLOCKED_METADATA_KEYS = new Set([
  "email",
  "cpf",
  "cpfcnpj",
  "document",
  "phone",
  "telefone",
  "whatsapp",
  "ip",
  "useragent",
  "signedbydocument",
  "signedbyname",
]);

function sanitizeMetadata(
  metadata: Prisma.InputJsonValue | undefined,
): Prisma.InputJsonValue | undefined {
  if (
    metadata === undefined ||
    metadata === null ||
    typeof metadata !== "object" ||
    Array.isArray(metadata)
  ) {
    return metadata;
  }
  const entries = Object.entries(metadata as Record<string, unknown>);
  const blockedKeys = entries
    .map(([key]) => key)
    .filter((key) => BLOCKED_METADATA_KEYS.has(key.toLowerCase()));
  if (blockedKeys.length === 0) return metadata;

  console.warn(
    `[comercial] logCommercialEvent: chave(s) de metadata removida(s) por padrão de PII: ${blockedKeys.join(", ")}`,
  );
  return Object.fromEntries(
    entries.filter(([key]) => !BLOCKED_METADATA_KEYS.has(key.toLowerCase())),
  ) as Prisma.InputJsonValue;
}

/** Grava um evento da trilha. Best-effort: nunca lança. */
export async function logCommercialEvent(
  input: CommercialEventInput,
): Promise<void> {
  try {
    const tenantId = input.tenantId ?? (await getCurrentTenantId());
    await prisma.commercialFlowEvent.create({
      data: {
        tenantId,
        space: input.space,
        type: input.type,
        message: input.message,
        dealId: input.dealId ?? null,
        proposalId: input.proposalId ?? null,
        contractId: input.contractId ?? null,
        invoiceId: input.invoiceId ?? null,
        ticketId: input.ticketId ?? null,
        metadata: sanitizeMetadata(input.metadata),
        createdById: input.userId ?? null,
      },
    });
  } catch (err) {
    console.error("[comercial] falha ao registrar evento do fluxo:", err);
  }
}

/**
 * Mesmo evento, gravado DENTRO de uma transação — para quando a trilha é
 * parte da transição (a transição e o seu registro existem juntos ou nenhum
 * dos dois). Diferente de `logCommercialEvent`, LANÇA: engolir um erro no
 * meio de uma transação do Postgres a deixaria abortada em silêncio.
 */
export async function recordCommercialEventTx(
  tx: Prisma.TransactionClient,
  input: CommercialEventInput & { tenantId: string },
): Promise<void> {
  await tx.commercialFlowEvent.create({
    data: {
      tenantId: input.tenantId,
      space: input.space,
      type: input.type,
      message: input.message,
      dealId: input.dealId ?? null,
      proposalId: input.proposalId ?? null,
      contractId: input.contractId ?? null,
      invoiceId: input.invoiceId ?? null,
      ticketId: input.ticketId ?? null,
      metadata: sanitizeMetadata(input.metadata),
      createdById: input.userId ?? null,
    },
  });
}

export interface CommercialFlowEventDTO {
  id: string;
  type: string;
  message: string;
  dealId: string | null;
  proposalId: string | null;
  contractId: string | null;
  invoiceId: string | null;
  createdAt: string;
}

/** Trilha de uma proposta e de todo o contrato/cobrança que saiu dela. */
export async function listCommercialEvents(filters: {
  dealId?: string;
  proposalId?: string;
  contractId?: string;
  invoiceId?: string;
  limit?: number;
}): Promise<CommercialFlowEventDTO[]> {
  const or: Prisma.CommercialFlowEventWhereInput[] = [];
  if (filters.dealId) or.push({ dealId: filters.dealId });
  if (filters.proposalId) or.push({ proposalId: filters.proposalId });
  if (filters.contractId) or.push({ contractId: filters.contractId });
  if (filters.invoiceId) or.push({ invoiceId: filters.invoiceId });
  if (or.length === 0) return [];

  const tenantId = await getCurrentTenantId();
  const rows = await prisma.commercialFlowEvent.findMany({
    where: { tenantId, OR: or },
    orderBy: { createdAt: "desc" },
    take: filters.limit ?? 100,
  });
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    message: row.message,
    dealId: row.dealId,
    proposalId: row.proposalId,
    contractId: row.contractId,
    invoiceId: row.invoiceId,
    createdAt: row.createdAt.toISOString(),
  }));
}
