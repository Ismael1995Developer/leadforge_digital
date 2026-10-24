/**
 * O aviso de "nova OS" à equipe — enviado UMA vez, com o resultado gravado e o
 * reenvio protegido.
 *
 * Três problemas que o código anterior (um `sendEmail` dentro de `try/catch`
 * na rota) tinha, e este módulo resolve:
 *
 * 1. **A falha nunca era detectada.** O `sendEmail` do projeto NÃO lança:
 *    captura o erro e devolve `{ success: false }`. Um `try/catch` em volta
 *    dele nunca dispara, e um SMTP fora do ar parecia sucesso. Aqui o
 *    resultado é conferido de verdade.
 * 2. **Nada registrava o que aconteceu.** Sem um lugar onde gravar, "a equipe
 *    não recebeu" era indistinguível de "ninguém abriu chamado". A linha de
 *    `TicketEmailDelivery` guarda o estado, as tentativas e a categoria do
 *    erro (nunca o erro cru — ele traz host e usuário do SMTP).
 * 3. **Reenviar duplicava.** Agora há uma linha por (chamado, tipo), com
 *    `@@unique` no banco: duas execuções disputam a MESMA linha.
 *
 * Como a unicidade é garantida — RESERVA, não transação aberta:
 *
 *   ensure linha → reserva (compare-and-swap em `claimedAt`) → SMTP → grava
 *
 * Segurar uma transação durante o SMTP faria um timeout de conexão derrubar a
 * transação INTEIRA, inclusive o registro da falha: o resultado seria "não sei
 * o que houve". Com a reserva, o SMTP roda fora de qualquer transação e o
 * desfecho é sempre gravado. A reserva expira sozinha (`CLAIM_LEASE_MS`), então
 * um processo que cai no meio do envio nunca trava a OS para sempre.
 *
 * ---- O reenvio tem limite (`RESEND_LIMITS`) ----
 *
 * O botão "Reenviar aviso" dispara e-mail do servidor. Sem freio, um clique
 * repetido, um script ou um admin insistindo martelam o SMTP e a caixa da
 * equipe. Cada pedido de REENVIO (`trigger: "RESEND"`) é contado contra:
 *
 *   - um intervalo mínimo entre reenvios da MESMA OS (cooldown);
 *   - um teto de reenvios por OS por dia;
 *   - um teto por usuário por hora;
 *   - um teto por tenant por hora.
 *
 * O envio automático da criação (`trigger: "CREATE"`) NÃO sofre limite: é um
 * por OS, e barrá-lo esconderia uma OS da equipe.
 *
 * O controle é PERSISTENTE — vive em `TicketEmailAttempt`, no Postgres. O
 * `rateLimit` de `lib/rate-limit.ts` é um mapa em memória, por instância: com
 * duas instâncias cada uma teria a sua cota, e um restart a zeraria. Aqui vale
 * o mesmo que já vale para `TelegramChatRateLimit`: a contagem sobrevive a
 * restart e é única entre instâncias. A diferença é que ali há um contador por
 * chave; aqui precisamos de quatro recortes (OS, usuário, tenant e o cooldown)
 * e de uma trilha de auditoria, então a própria tabela de tentativas é o
 * limitador — as contagens são consultas sobre as linhas.
 *
 * A atomicidade vem do padrão do projeto (`withProposalInvoiceLock`,
 * `consumeTelegramLinkCode`): um `pg_advisory_xact_lock` por tenant serializa
 * a decisão "posso?" + a gravação da tentativa numa transação CURTA. Sem o
 * lock, dez pedidos simultâneos leriam todos "9 de 10" e passariam todos. O
 * SMTP nunca roda dentro dessa transação.
 *
 * A tentativa nasce NA RESERVA, antes do SMTP: um envio que cai no meio
 * continua contando, e o limite nunca subconta o que aconteceu. Só `SKIPPED`
 * (sem destinatário — nenhum SMTP acionado) deixa de contar.
 *
 * ---- O que nunca vai para o registro ----
 *
 * Só a CATEGORIA acionável da falha (`describeEmailFailure`). O erro cru do
 * SMTP — host, usuário, trecho de resposta — não é gravado na tentativa, na
 * entrega, no log nem devolvido à tela.
 *
 * Risco residual aceito, o mesmo já documentado em `sendProposalByEmail`: se o
 * processo cair DEPOIS de o SMTP aceitar e ANTES de gravar `SENT`, a reserva
 * expira e o envio se repete — a equipe recebe duas vezes. É a escolha certa
 * entre duas falhas possíveis: aqui, incômodo; a alternativa seria uma OS que
 * a equipe jamais soube que existe.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { sendEmail } from "@backend/lib/email/sender";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import { describeEmailFailure } from "@backend/lib/email/test-message";
import { logWarn } from "@backend/lib/observability/logger";
import { getSpaceLogo } from "@backend/lib/marca/repository";
import { getClientLogoForEmbedding } from "@backend/lib/marca/client-brand";
import { getTicketForm, type TicketFormConfig } from "./form-config";
import { resolveOpeningRecipients } from "./notification-config";
import {
  claimTicketEmailAttempt,
  ensureTicketEmailDelivery,
  finalizeTicketEmailDelivery,
  CLAIM_LEASE_MS,
} from "./ticket-email-delivery";

export { CLAIM_LEASE_MS };

/** Os limites do REENVIO. Constantes de código: mudar exige revisão, não um clique. */
export const RESEND_LIMITS = {
  /** Intervalo mínimo entre dois reenvios da mesma OS. */
  cooldownMs: 60_000,
  perTicket: { max: 5, windowMs: 24 * 60 * 60_000 },
  perUser: { max: 10, windowMs: 60 * 60_000 },
  perTenant: { max: 30, windowMs: 60 * 60_000 },
} as const;

export const NO_RECIPIENT_MESSAGE =
  "Nenhum e-mail cadastrado para receber os avisos de novos chamados deste espaço.";

export type ResendLimitReason =
  | "COOLDOWN"
  | "TICKET_LIMIT"
  | "USER_LIMIT"
  | "TENANT_LIMIT";

export type OpeningEmailOutcome =
  | { outcome: "SENT" }
  /** Já tinha saído. Nada foi enviado agora — é o que impede a duplicidade. */
  | { outcome: "ALREADY_SENT" }
  /** Outro envio está em curso (reserva válida). Nada foi enviado agora. */
  | { outcome: "IN_PROGRESS" }
  | { outcome: "FAILED"; message: string }
  | { outcome: "SKIPPED"; message: string }
  /** Limite de reenvio atingido. Nada foi enviado agora. */
  | {
      outcome: "RATE_LIMITED";
      reason: ResendLimitReason;
      retryAfterSeconds: number;
      message: string;
    }
  | { outcome: "NOT_FOUND" };

/**
 * QUEM está pedindo o envio. Um reenvio exige o usuário — sem isso o limite
 * por usuário não teria a quem se aplicar, e omiti-lo seria um jeito de
 * furá-lo. O tipo faz o compilador recusar esse esquecimento.
 */
export type OpeningEmailRequest =
  | { trigger: "CREATE"; now?: Date }
  | { trigger: "RESEND"; requestedById: string; now?: Date };

function baseUrl(): string {
  return process.env.NEXT_PUBLIC_BASE_URL || "https://leadforgedigital.com.br";
}

/**
 * Link da OS no painel. Exige LOGIN e acesso ao espaço — quem não tem não abre
 * nada —, e não carrega token, e-mail nem nome: só o id do chamado.
 */
export function ticketPanelUrl(ticketId: string): string {
  return `${baseUrl()}/dashboard/tickets?ticketId=${encodeURIComponent(ticketId)}`;
}

/** Aplica o logo salvo no banco pelo admin, se houver. Exportada — o e-mail
 *  de `QUEUE_ENTERED` (`queue-email.ts`, etapa 7) reusa a MESMA função, em
 *  vez de uma segunda versão da mesma busca de logo. */
export async function brandedConfig(
  space: string,
  cfg: TicketFormConfig,
  projectPlanId?: string | null,
): Promise<TicketFormConfig> {
  const [dbLogo, linkedClients] = await Promise.all([
    getSpaceLogo(space),
    projectPlanId
      ? prisma.meeting.findMany({
          where: {
            projectPlanId,
            tenantId: "leadforge",
            space,
            deletedAt: null,
            clientId: { not: null },
          },
          select: { clientId: true },
          distinct: ["clientId"],
          take: 2,
        })
      : Promise.resolve([]),
  ]);
  // Mais de um cliente nas reuniões do projeto = vínculo ambíguo: sem
  // co-branding. Nunca escolhemos uma marca parceira por suposição.
  const clientId =
    linkedClients.length === 1 ? linkedClients[0].clientId : null;
  const clientLogo = clientId
    ? await getClientLogoForEmbedding(clientId)
    : null;
  if (!dbLogo && !clientLogo) return cfg;
  return {
    ...cfg,
    brand: {
      ...cfg.brand,
      ...(dbLogo ? { logoUrl: `${baseUrl()}/api/marca/${space}/logo` } : {}),
      ...(clientLogo && clientId
        ? {
            partnerLogoUrl: `${baseUrl()}/api/public/clientes/${clientId}/logo`,
          }
        : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Limites do reenvio
// ---------------------------------------------------------------------------

/**
 * O que CONTA como tentativa para o limite: tudo que pode ter tocado o SMTP —
 * enviado, falhado, ou ainda sem desfecho (em curso, ou que caiu no meio).
 * `SKIPPED` não conta: nenhum e-mail foi tentado.
 *
 * O `outcome: null` é explícito de propósito: `NOT` sobre coluna nulável
 * descarta a linha em silêncio no Postgres (`NULL <> 'SKIPPED'` é NULL), e uma
 * tentativa em curso sairia da conta.
 */
const CONTA_NO_LIMITE = {
  OR: [{ outcome: null }, { outcome: { in: ["SENT", "FAILED"] } }],
} satisfies Prisma.TicketEmailAttemptWhereInput;

interface Bloqueio {
  reason: ResendLimitReason;
  retryAfterMs: number;
}

/**
 * Janela deslizante: se já há `max` tentativas dentro da janela, o pedido só
 * passa quando a mais antiga DENTRO da conta sair dela — a `max`-ésima mais
 * recente. Devolve quanto falta, ou nulo se ainda há vaga.
 */
async function bloqueioPorJanela(
  tx: Prisma.TransactionClient,
  escopo: Prisma.TicketEmailAttemptWhereInput,
  limite: { max: number; windowMs: number },
  now: Date,
): Promise<number | null> {
  const desde = new Date(now.getTime() - limite.windowMs);
  const recentes = await tx.ticketEmailAttempt.findMany({
    where: {
      trigger: "RESEND",
      ...CONTA_NO_LIMITE,
      ...escopo,
      startedAt: { gt: desde },
    },
    orderBy: { startedAt: "desc" },
    take: limite.max,
    select: { startedAt: true },
  });
  if (recentes.length < limite.max) return null;
  return (
    recentes[limite.max - 1].startedAt.getTime() +
    limite.windowMs -
    now.getTime()
  );
}

/**
 * Avalia os quatro limites e devolve o que mais demora a liberar — quem
 * tentasse de novo no primeiro prazo esbarraria no seguinte.
 *
 * Só chamar com o lock do tenant tomado: é ele que faz "contar e gravar" ser
 * uma decisão só.
 */
async function avaliarLimitesDeReenvio(
  tx: Prisma.TransactionClient,
  ctx: {
    deliveryId: string;
    tenantId: string;
    requestedById: string;
    now: Date;
  },
): Promise<Bloqueio | null> {
  const { deliveryId, tenantId, requestedById, now } = ctx;
  const bloqueios: Bloqueio[] = [];

  const ultima = await tx.ticketEmailAttempt.findFirst({
    where: { trigger: "RESEND", ...CONTA_NO_LIMITE, deliveryId },
    orderBy: { startedAt: "desc" },
    select: { startedAt: true },
  });
  if (ultima) {
    const espera =
      ultima.startedAt.getTime() + RESEND_LIMITS.cooldownMs - now.getTime();
    if (espera > 0)
      bloqueios.push({ reason: "COOLDOWN", retryAfterMs: espera });
  }

  const janelas: Array<
    [
      ResendLimitReason,
      Prisma.TicketEmailAttemptWhereInput,
      { max: number; windowMs: number },
    ]
  > = [
    ["TICKET_LIMIT", { deliveryId }, RESEND_LIMITS.perTicket],
    // O usuário é contado DENTRO do tenant: o lock é por tenant, então só
    // assim ele cobre o recorte inteiro (um usuário em dois tenants não
    // furaria o teto correndo entre eles).
    ["USER_LIMIT", { tenantId, requestedById }, RESEND_LIMITS.perUser],
    ["TENANT_LIMIT", { tenantId }, RESEND_LIMITS.perTenant],
  ];
  for (const [reason, escopo, limite] of janelas) {
    const espera = await bloqueioPorJanela(tx, escopo, limite, now);
    if (espera !== null) bloqueios.push({ reason, retryAfterMs: espera });
  }

  if (bloqueios.length === 0) return null;
  return bloqueios.reduce((a, b) => (b.retryAfterMs > a.retryAfterMs ? b : a));
}

function humanizar(seconds: number): string {
  if (seconds < 90) return `${seconds} segundo${seconds === 1 ? "" : "s"}`;
  const min = Math.ceil(seconds / 60);
  if (min < 90) return `${min} minutos`;
  const h = Math.ceil(min / 60);
  return `${h} hora${h === 1 ? "" : "s"}`;
}

function mensagemDeLimite(
  reason: ResendLimitReason,
  retryAfterSeconds: number,
): string {
  const quando = humanizar(retryAfterSeconds);
  switch (reason) {
    case "COOLDOWN":
      return `O aviso desta OS acabou de ser reenviado. Aguarde ${quando} para tentar de novo.`;
    case "TICKET_LIMIT":
      return `Esta OS já atingiu o limite de reenvios do dia. Tente de novo em ${quando}.`;
    case "USER_LIMIT":
      return `Você fez muitos reenvios em pouco tempo. Tente de novo em ${quando}.`;
    case "TENANT_LIMIT":
      return `A equipe atingiu o limite de reenvios por hora. Tente de novo em ${quando}.`;
  }
}

// ---------------------------------------------------------------------------
// Reserva
// ---------------------------------------------------------------------------

type Reserva =
  | { kind: "RESERVED"; attemptId: string }
  | { kind: "ALREADY_SENT" }
  | { kind: "IN_PROGRESS" }
  | { kind: "NOT_FOUND" }
  | {
      kind: "RATE_LIMITED";
      reason: ResendLimitReason;
      retryAfterSeconds: number;
    };

/**
 * Decide se este pedido pode enviar e, se puder, reserva a OS e grava a
 * tentativa — tudo numa transação curta, sem SMTP dentro.
 *
 * A reserva (`claimedAt`) e a linha da tentativa entram juntas: uma reserva
 * sem tentativa seria um envio que a trilha não conhece.
 */
async function reservarTentativa(
  ticket: { id: string; tenantId: string },
  request: OpeningEmailRequest,
): Promise<Reserva> {
  return prisma.$transaction(
    async (tx) => {
      // Só o REENVIO passa pelo lock do tenant. O envio da criação não
      // disputa limite nenhum — e não deve fazer fila atrás de reenvios.
      if (request.trigger === "RESEND") {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ticket-email-resend:${ticket.tenantId}`})::bigint)`;
      }
      // O relógio é lido DEPOIS do lock: quem esperou na fila não decide com
      // um "agora" de antes de a fila andar.
      const now = request.now ?? new Date();

      // Pré-checagem SÓ para o REENVIO: o limite de `RESEND_LIMITS` precisa
      // do `deliveryId` e do desfecho ("já enviado?", "em curso?") ANTES de
      // decidir se aplica o limite — devolver RATE_LIMITED para uma OS que
      // já foi enviada seria uma resposta errada. `claimTicketEmailAttempt`,
      // abaixo, refaz esta mesma checagem (é rápida, mesma transação): é o
      // preço de reusar o motor genérico sem inventar uma segunda versão
      // dele só para encaixar o limite de reenvio no meio.
      if (request.trigger === "RESEND") {
        const entrega = await tx.ticketEmailDelivery.findUnique({
          where: { ticketId_kind: { ticketId: ticket.id, kind: "OPENING" } },
          select: { id: true, status: true, claimedAt: true },
        });
        if (!entrega) return { kind: "NOT_FOUND" };
        if (entrega.status === "SENT") return { kind: "ALREADY_SENT" };
        const validade = new Date(now.getTime() - CLAIM_LEASE_MS);
        if (entrega.claimedAt && entrega.claimedAt >= validade) {
          return { kind: "IN_PROGRESS" };
        }

        const bloqueio = await avaliarLimitesDeReenvio(tx, {
          deliveryId: entrega.id,
          tenantId: ticket.tenantId,
          requestedById: request.requestedById,
          now,
        });
        if (bloqueio) {
          return {
            kind: "RATE_LIMITED",
            reason: bloqueio.reason,
            retryAfterSeconds: Math.max(
              1,
              Math.ceil(bloqueio.retryAfterMs / 1000),
            ),
          };
        }
      }

      const claim = await claimTicketEmailAttempt(
        tx,
        ticket,
        "OPENING",
        request.trigger,
        request.trigger === "RESEND" ? request.requestedById : null,
        now,
      );
      switch (claim.kind) {
        case "NOT_FOUND":
          return { kind: "NOT_FOUND" };
        case "ALREADY_SENT":
          return { kind: "ALREADY_SENT" };
        case "IN_PROGRESS":
          return { kind: "IN_PROGRESS" };
        case "CLAIMED":
          return { kind: "RESERVED", attemptId: claim.attemptId };
      }
    },
    // O lock enfileira os reenvios do tenant: sob rajada, o último espera
    // todos os anteriores. Cada transação é de milissegundos, mas o teto
    // padrão (2s de espera por conexão, 5s de duração) é apertado demais para
    // uma fila.
    { timeout: 15_000, maxWait: 15_000 },
  );
}

/**
 * Envia (ou reenvia) o aviso de abertura da OS.
 *
 * Idempotente e seguro sob concorrência: pode ser chamado pela criação e por
 * um botão de reenvio ao mesmo tempo, e no máximo UM e-mail sai por vez — e
 * nenhum depois de `SENT`. O REENVIO ainda passa pelos limites de
 * `RESEND_LIMITS`. Nunca lança por falha de SMTP: o desfecho vem no retorno, e
 * a OS já existe independentemente dele.
 */
export async function deliverOpeningEmail(
  ticketId: string,
  request: OpeningEmailRequest,
): Promise<OpeningEmailOutcome> {
  const ticket = await prisma.ticket.findFirst({
    where: { id: ticketId, deletedAt: null },
  });
  if (!ticket) return { outcome: "NOT_FOUND" };

  await ensureTicketEmailDelivery(ticketId, "OPENING");

  const reserva = await reservarTentativa(ticket, request);
  switch (reserva.kind) {
    case "NOT_FOUND":
      return { outcome: "NOT_FOUND" };
    case "ALREADY_SENT":
      return { outcome: "ALREADY_SENT" };
    case "IN_PROGRESS":
      return { outcome: "IN_PROGRESS" };
    case "RATE_LIMITED": {
      // Sem destinatário, sem assunto: só o suficiente para ver um abuso.
      await logWarn({
        scope: "tickets-abertura",
        action: "reenvio-limitado",
        message: "Reenvio do aviso de abertura barrado por limite.",
        tenantId: ticket.tenantId,
        space: ticket.space,
        userId:
          request.trigger === "RESEND" ? request.requestedById : undefined,
        metadata: { ticketId, reason: reserva.reason },
      });
      return {
        outcome: "RATE_LIMITED",
        reason: reserva.reason,
        retryAfterSeconds: reserva.retryAfterSeconds,
        message: mensagemDeLimite(reserva.reason, reserva.retryAfterSeconds),
      };
    }
    case "RESERVED":
      break;
  }

  const clock = () => request.now ?? new Date();
  const finalizar = (
    entrega: Prisma.TicketEmailDeliveryUpdateInput,
    tentativa: Prisma.TicketEmailAttemptUpdateInput,
  ) =>
    finalizeTicketEmailDelivery(
      ticketId,
      "OPENING",
      reserva.attemptId,
      entrega,
      tentativa,
    );

  const form = getTicketForm(ticket.space);
  const destinatarios = await resolveOpeningRecipients(
    ticket.tenantId,
    ticket.space,
    form,
  );

  if (!form || destinatarios.to.length === 0) {
    await finalizar(
      { status: "SKIPPED", lastError: NO_RECIPIENT_MESSAGE, claimedAt: null },
      { finishedAt: clock(), outcome: "SKIPPED" },
    );
    return { outcome: "SKIPPED", message: NO_RECIPIENT_MESSAGE };
  }

  let falha: string | null = null;
  let templateSource: "SYSTEM" | "SPACE_OVERRIDE" = "SYSTEM";
  let templateMode: "CODE_RENDERER" | "STRING_TEMPLATE" = "CODE_RENDERER";
  try {
    const cfg = await brandedConfig(ticket.space, form, ticket.projectPlanId);
    // CC por Space (Central de E-mails, Etapa 2). Sem config → []. TO e
    // replyTo continuam exclusivos desta regra de negócio.
    const dispatch = await resolveEmailDispatch({
      eventKey: "ticket.opened",
      tenantId: ticket.tenantId,
      space: ticket.space,
      to: destinatarios.to,
      clientId: ticket.clientId,
    });
    // Template: CODE_RENDERER ou SPACE_OVERRIDE (feature flag, Etapa 9B/9C).
    // Qualquer falha de personalização cai no renderer padrão — uma vez.
    // SMTP/Delivery/retry ficam intactos depois desta resolução.
    // Retry resolve o template de novo (sem snapshot na Delivery).
    const { renderTicketOpenedForDispatch } = await import(
      "@backend/lib/email/templates/render-dispatch"
    );
    const rendered = await renderTicketOpenedForDispatch({
      tenantId: ticket.tenantId,
      space: ticket.space,
      ticket,
      cfg,
      panelUrl: ticketPanelUrl(ticket.id),
    });
    templateSource = rendered.templateSource;
    templateMode = rendered.mode;
    const resultado = await sendEmail({
      to: destinatarios.to,
      ...(dispatch.cc.length > 0 ? { cc: dispatch.cc } : {}),
      ...(dispatch.senderProfile
        ? { senderProfile: dispatch.senderProfile }
        : {}),
      // Responder ao aviso responde ao SOLICITANTE — é a conveniência que o
      // e-mail da equipe sempre teve. O solicitante nunca é destinatário.
      replyTo: ticket.requesterEmail,
      subject: rendered.subject,
      html: rendered.html,
    });
    // Sucesso é o que o SMTP CONFIRMOU. `undefined`/`{ success: false }` são
    // falha — nunca "não deu erro, então deu certo".
    if (resultado?.success !== true) {
      falha = resultado?.error ?? "Falha no envio";
    }
  } catch (error) {
    // O sender real não lança, mas um transporter que falha ao inicializar
    // (credenciais ausentes) ou um bug de renderização podem.
    falha = error instanceof Error ? error.message : String(error);
  }

  if (falha === null) {
    const agora = clock();
    await finalizar(
      {
        status: "SENT",
        sentAt: agora,
        attemptedAt: agora,
        attempts: { increment: 1 },
        lastError: null,
        claimedAt: null,
      },
      { finishedAt: agora, outcome: "SENT" },
    );
    return { outcome: "SENT" };
  }

  // Só a CATEGORIA acionável vai para o banco e para a tela.
  const categoria = describeEmailFailure(falha);
  const agora = clock();
  const gravado = await finalizar(
    {
      status: "FAILED",
      attemptedAt: agora,
      attempts: { increment: 1 },
      lastError: categoria,
      claimedAt: null,
    },
    { finishedAt: agora, outcome: "FAILED", errorCategory: categoria },
  );
  await logWarn({
    scope: "tickets-abertura",
    action: "falha-envio",
    message: "Aviso de abertura da OS não foi aceito pelo SMTP.",
    tenantId: ticket.tenantId,
    space: ticket.space,
    // Sem destinatário, sem assunto, sem o erro cru.
    metadata: {
      ticketId,
      attempts: gravado.attempts,
      templateSource,
      templateMode,
    },
  });
  return { outcome: "FAILED", message: categoria };
}
