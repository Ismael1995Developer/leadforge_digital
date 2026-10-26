/**
 * Schemas Zod do módulo de Tickets.
 * - publicTicketSchema: abertura pública (exige consentimento LGPD).
 * - updateTicketSchema: triagem no painel (status/prioridade/notas).
 */

import { z } from "zod";
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH } from "./approval-decision";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const priorityEnum = z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]);

/**
 * "Você consegue continuar trabalhando?" — a resposta do SOLICITANTE.
 *
 * Opcional no schema porque o formulário público pode ser respondido por
 * alguém que não sabe; recusar a abertura por causa disso seria pior que
 * receber o ticket sem o dado. Quando vem, entra como insumo de prioridade e
 * de fila — nunca como decisão, que continua sendo da triagem.
 */
const workImpactEnum = z.enum(["BLOCKED", "LIMITED", "CAN_WAIT"]);
const statusEnum = z.enum([
  "OPEN",
  "IN_QUEUE",
  "IN_PROGRESS",
  "WAITING",
  "RESOLVED",
  "CLOSED",
  "CANCELLED",
]);

/**
 * Abertura pública. `space` vem do slug da URL. `consent` precisa ser true
 * (LGPD). `desiredDate` aceita "YYYY-MM-DD" (input date). `website`/`fax` são
 * honeypots — se preenchidos, a rota descarta silenciosamente.
 */
export const publicTicketSchema = z.object({
  space: z.string().trim().min(2).max(40),
  type: z.string().trim().min(1, "Selecione o tipo do chamado").max(60),
  category: optStr(60),
  subject: optStr(140),
  description: optStr(4000),

  requesterName: z.string().trim().min(2, "Informe seu nome").max(120),
  requesterEmail: z.string().trim().email("E-mail inválido").max(180),
  requesterPhone: optStr(40),

  priority: priorityEnum.default("MEDIUM"),
  workImpact: workImpactEnum.optional(),
  desiredDate: z.preprocess(
    emptyToUndef,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
      .optional(),
  ),

  cep: optStr(12),
  address: optStr(200),
  addressNumber: optStr(20),
  complement: optStr(120),
  neighborhood: optStr(120),
  city: optStr(120),
  state: optStr(2),

  consent: z.boolean(),

  /**
   * Referência de projeto em TEXTO LIVRE (formato anterior ao select do
   * portal; mantido para compatibilidade). Nunca é um `projectPlanId`:
   * aceitar id do navegador seria confiar num identificador que o visitante
   * escolhe. O vínculo real é decisão da triagem.
   */
  projectReference: optStr(160),

  /**
   * A pessoa marcou "relacionado a um projeto?", mesmo sem saber o nome.
   * Vira apenas PEDIDO de vínculo (REQUESTED): quem decide é a equipe.
   */
  relatedToProject: z.boolean().optional(),

  /**
   * Projeto escolhido no select do portal: a REFERÊNCIA OPACA que o endpoint
   * público entregou, nunca o id interno. O servidor só a aceita se o projeto
   * continuar liberado e em Beta/garantia válida; mesmo assim vira apenas
   * PEDIDO de vínculo (REQUESTED). Vazio = "Não sei / Não tenho certeza".
   */
  projectRef: optStr(64),

  // anti-bot (Cloudflare Turnstile) — opcional aqui de propósito: quem exige
  // é o servidor, e só quando TURNSTILE_SECRET_KEY existe (ver lib/turnstile).
  // Tornar obrigatório no schema quebraria o ambiente local/test, onde o
  // Turnstile fica desligado — mesmo padrão de bio-instagram/validation.ts.
  turnstileToken: z.string().optional(),

  // honeypots — bots costumam preencher; devem ficar vazios.
  website: z.string().max(0).optional().or(z.literal("")),
  fax: z.string().max(0).optional().or(z.literal("")),
});

export type PublicTicketInput = z.infer<typeof publicTicketSchema>;

/**
 * Triagem: tudo opcional (atualização parcial).
 *
 * `priority` é a "urgência aprovada" da fila (2C, seção 3.2) — mudá-la
 * DEPOIS da triagem é reclassificação de SLA (D9), só admin (checado na
 * rota, que é quem tem a sessão) e sempre com `priorityChangeReason`
 * (mesmo mínimo de 5 caracteres do motivo de recusa/adiamento — reaproveita
 * `MIN_REASON_LENGTH`, não duplica o número). `status` continua sem essa
 * exigência: D9 diz explicitamente que ele "segue sem controle extra — a
 * fila não depende dele".
 */
export const updateTicketSchema = z
  .object({
    status: statusEnum.optional(),
    priority: priorityEnum.optional(),
    /**
     * Motivo da reclassificação — só a TRILHA lê este campo
     * (`ticket.priority_changed`); nunca é persistido em coluna do Ticket,
     * assim como `decisionReason`/`projectLinkReason` não guardam histórico
     * de trocas anteriores, só a razão do estado atual.
     */
    priorityChangeReason: optStr(MAX_REASON_LENGTH),
    internalNotes: optStr(4000),
    subject: optStr(140),
  })
  .superRefine((data, ctx) => {
    if (data.priority === undefined) return;
    if (
      !data.priorityChangeReason ||
      data.priorityChangeReason.length < MIN_REASON_LENGTH
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["priorityChangeReason"],
        message: `Conte o motivo da mudança de prioridade (mínimo ${MIN_REASON_LENGTH} caracteres) — é o que fica na trilha do chamado.`,
      });
    }
  });

export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;

/**
 * Conclusão da triagem.
 *
 * `estimatedMinutes` é livre (o seletor da UI oferece presets, mas
 * "Personalizado" precisa passar) — o limite alto existe só para barrar
 * absurdo digitado sem querer. O mínimo é 1: estimativa zero seria "não
 * estimei", e é isso que a triagem existe para produzir.
 *
 * `billable` é obrigatório e sem default: a decisão de faturar ou não é o
 * ponto da triagem, e um default silencioso a tomaria por quem tria.
 */
export const triageTicketSchema = z.object({
  priority: priorityEnum,
  estimatedMinutes: z.number().int().min(1).max(100_000),
  technicalAnalysis: z
    .string()
    .trim()
    .min(10, "Descreva a análise técnica — ela vai para o solicitante.")
    .max(4000),
  billable: z.boolean(),
  billingReason: optStr(400),
  internalNotes: optStr(4000),
  /**
   * Client do chamado escolhido na triagem. Ausente = não mexe no vínculo;
   * `null` = sem Client. Só o id: o servidor revalida tenant, espaço e status
   * (`applyTicketClientTx`).
   */
  clientId: z.string().trim().min(1).max(64).nullable().optional(),
});

export type TriageTicketInput = z.infer<typeof triageTicketSchema>;

/** Vínculo do chamado com o Client pelo card, fora da triagem. */
export const ticketClientLinkSchema = z
  .object({ clientId: z.string().trim().min(1).max(64).nullable() })
  .strict();

/**
 * Decisão do responsável sobre o vínculo do chamado com um projeto.
 *
 * Só INTENÇÃO administrativa: qual projeto, aprovar ou rejeitar, bug ou
 * melhoria e o motivo. Faturabilidade nunca vem daqui — é derivada no
 * service a partir da etapa do projeto. `.strict()` RECUSA quem mandar
 * `billable`/`billingKind` junto, em vez de ignorar em silêncio: um cliente
 * que tenta decidir cobrança precisa ouvir um "não", não um "ok".
 */
export const projectLinkDecisionSchema = z.discriminatedUnion("decision", [
  z
    .object({
      decision: z.literal("APPROVE"),
      projectPlanId: z.string().trim().min(1).max(64),
      workKind: z.enum(["BUG", "IMPROVEMENT"]),
      reason: optStr(400),
    })
    .strict(),
  z
    .object({
      decision: z.literal("REJECT"),
      reason: z
        .string()
        .trim()
        .min(3, "Informe por que o vínculo foi rejeitado.")
        .max(400),
    })
    .strict(),
]);

export type ProjectLinkDecisionInput = z.infer<
  typeof projectLinkDecisionSchema
>;

/**
 * Decisão do aprovador vinda do link do e-mail.
 *
 * Só o FORMATO. Motivo obrigatório, data no futuro e limite do adiamento são
 * regras de `normalizeClientDecision` — o repositório as aplica de qualquer
 * forma (o backend não confia no navegador), e manter uma cópia aqui só
 * as faria divergir. O que este schema faz é impedir que lixo chegue lá:
 * o motivo tem teto para não virar depósito de texto, e a data tem o formato
 * exato do campo `<input type="date">`.
 */
export const clientDecisionSchema = z.object({
  token: z.string().trim().min(32).max(200),
  decision: z.enum(["APPROVED", "REJECTED", "DEFERRED"]),
  reason: z.string().max(2000).optional().nullable(),
  deferredUntil: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
});

/**
 * Resposta do solicitante ao pedido de confirmação (2D). Só o formato: o
 * motivo obrigatório da contestação e os limites são de `closure.ts`.
 */
export const closureResponseSchema = z.object({
  token: z.string().trim().min(32).max(200),
  action: z.enum(["ACCEPT", "CONTEST"]),
  reason: z.string().max(2000).optional().nullable(),
});

/** Avaliação do atendimento (2D) — nota inteira 1–5, comentário opcional. */
export const closureFeedbackSchema = z.object({
  token: z.string().trim().min(32).max(200),
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(2000).optional().nullable(),
});

/** Decisão do gestor sobre o encerramento (2D). Justificativa: `closure.ts`. */
export const closureManagerDecisionSchema = z
  .object({
    decision: z.enum(["CONFIRM_REOPEN", "CLOSE"]),
    justification: z.string().max(2000).optional().nullable(),
  })
  .strict();

/**
 * Comunicação manual ao solicitante (2E). Só o formato: modelo existente,
 * variáveis da allowlist e limites ficam em `communication.ts`. Nenhum campo
 * de destinatário, CC, remetente ou cabeçalho — `.strict()` recusa extras.
 * `requestId` (UUID gerado pela tela) torna o envio idempotente.
 */
export const ticketCommunicationSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("preview"),
      templateId: z.string().trim().min(1).max(40),
      subject: z.string().max(400),
      body: z.string().max(6000),
    })
    .strict(),
  z
    .object({
      action: z.literal("send"),
      templateId: z.string().trim().min(1).max(40),
      subject: z.string().max(400),
      body: z.string().max(6000),
      requestId: z.string().uuid(),
    })
    .strict(),
]);

export type TicketCommunicationInput = z.infer<
  typeof ticketCommunicationSchema
>;

/**
 * Metas de SLA da fila (D1) e capacidade de atendimento (D12) —
 * `TicketQueueSettings`, tabela isolada da Precifica de propósito (D21: não
 * ampliar `PricingSettings`). 1–30 dias úteis cobre de "no mesmo dia" a
 * "um mês" sem abrir espaço para 0 (prazo instantâneo, sem sentido) nem
 * para um valor absurdo que nunca seria cumprido.
 */
export const updateTicketQueueSettingsSchema = z.object({
  slaUrgentBusinessDays: z.number().int().min(1).max(30),
  slaStandardBusinessDays: z.number().int().min(1).max(30),
  queueParallelism: z.number().int().min(1).max(50),
});

export type UpdateTicketQueueSettingsInput = z.infer<
  typeof updateTicketQueueSettingsSchema
>;
