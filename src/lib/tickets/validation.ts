/**
 * Schemas Zod do módulo de Tickets.
 * - publicTicketSchema: abertura pública (exige consentimento LGPD).
 * - updateTicketSchema: triagem no painel (status/prioridade/notas).
 */

import { z } from "zod";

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

/** Triagem: tudo opcional (atualização parcial). */
export const updateTicketSchema = z.object({
  status: statusEnum.optional(),
  priority: priorityEnum.optional(),
  internalNotes: optStr(4000),
  subject: optStr(140),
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
});

export type TriageTicketInput = z.infer<typeof triageTicketSchema>;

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

/** Decisão do solicitante vinda do link do e-mail. */
export const clientDecisionSchema = z.object({
  token: z.string().trim().min(32).max(200),
  decision: z.enum(["APPROVED", "REJECTED"]),
});
