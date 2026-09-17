/**
 * Repositório de Tickets.
 *
 * createTicket é PÚBLICO (a rota /api/chamados chama sem sessão) e recebe o
 * espaço explicitamente — gera o número sequencial por espaço de forma atômica.
 * As demais operações (lista/triagem) rodam no painel e usam o espaço ativo do
 * cookie (getActiveSpaceId), com soft delete.
 *
 * Ticket → Task (evolução): todo chamado ganha UMA Task automaticamente, na
 * MESMA transação da criação do Ticket — se a Task falhar, o Ticket inteiro
 * não é persistido (rollback), nunca fica "parcialmente vinculado". Chamados
 * legados (criados antes desta evolução) ficam com `taskId: null` até
 * `ensureTicketTask` ser chamada (botão "Criar tarefa", admin) — essa função
 * é idempotente e segura sob concorrência (advisory lock + `Ticket.taskId`/
 * `Task.ticketId` únicos no banco, defesa em profundidade).
 *
 * A Task NUNCA reaproveita `createTask` (lib/tarefas/repository.ts): aquela
 * função lê tenant/space do cookie/sessão ativa (`getActiveSpace()`/
 * `getCurrentTenantId()`) e usa o client global do Prisma — incompatível com
 * este contexto (rota pública sem sessão, e precisa rodar DENTRO da mesma
 * transação do Ticket). O que É reaproveitado: `getSpace()` (config pura,
 * sem I/O) pro status/coluna inicial corretos por espaço.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma, Ticket, TaskStatus, Priority } from "@prisma/client";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getSpace } from "@/lib/spaces/config";
import { getTicketForm } from "./form-config";
import { ticketTaskTitle } from "./task-title";
import { getPricingSettings } from "@/lib/precifica/repository";
import { displayProtocol, nextProtocol } from "./protocol";
import { canPreview, safeContentType } from "./attachment-serving";
import { deleteUpload, saveUpload } from "@/lib/uploads/storage";
import { resolveBillableRate } from "@/lib/jornada/finance/repository";
import { logCommercialEvent } from "@/lib/comercial/eventos";
import {
  decideExposure,
  estimatedAmountCents,
  triageDueAt,
  type ExposureDecision,
} from "./triage";
import { consumeApprovalToken, createApprovalToken } from "./approval";
import {
  decideApprovalNeed,
  resolveApprovalMode,
  triageOutcomeFor,
  type ApprovalNeed,
  type TicketApprovalMode,
} from "./approval-mode";
import {
  listTicketPortalProjects,
  resolveTicketPortalProject,
  type TicketPortalProjectDTO,
} from "./portal-projects";
import {
  PROJECT_LINK_PENDING_MESSAGE,
  betaReserveBalance,
  billableAmountCents,
  billingFieldsFor,
  checkBugAgainstReserve,
  classifyTicketBilling,
  projectLinkBlocksTriage,
  requestsProjectLink,
  type BetaReserve,
} from "./project-link";
import type {
  TicketCreatedDTO,
  TicketDetailDTO,
  TicketDTO,
  TicketListFilters,
  TicketStats,
  TicketTaskSummaryDTO,
} from "./types";
import type { PublicTicketInput, UpdateTicketInput } from "./validation";

const TENANT_ID = "leadforge";

/**
 * Dado de criação da Task 1:1 de um chamado — reaproveita tenant/space/
 * prioridade do próprio Ticket; `desiredDate` vira `dueDate` quando
 * informado. NUNCA copia PII do solicitante (nome/e-mail/telefone/endereço)
 * — quem precisar desses dados abre o chamado original (link via
 * `Task.ticketId`). NUNCA atribui responsável: não existe hoje um
 * "responsável padrão por Space" configurado de forma genérica (só o
 * `TeamRole` do fluxo comercial, amarrado a `ActivityTemplate` — reusar
 * aqui seria inventar uma convenção nova) — fica sem assignee até alguém
 * pegar a tarefa manualmente, exatamente como pedido.
 */
function ticketTaskCreateData(
  ticket: Ticket,
  status: TaskStatus,
  position: number,
): Prisma.TaskUncheckedCreateInput {
  return {
    tenantId: ticket.tenantId,
    space: ticket.space,
    title: ticketTaskTitle(ticket),
    priority: ticket.priority,
    dueDate: ticket.desiredDate,
    category: "SUPORTE",
    status,
    position,
    ticketId: ticket.id,
  };
}

export function toTicketDTO(t: Ticket): TicketDTO {
  return {
    id: t.id,
    space: t.space,
    number: t.number,
    code: t.code,
    type: t.type,
    category: t.category,
    subject: t.subject,
    description: t.description,
    requesterName: t.requesterName,
    requesterEmail: t.requesterEmail,
    requesterPhone: t.requesterPhone,
    priority: t.priority,
    priorityRequested: t.priorityRequested,
    desiredDate: t.desiredDate ? t.desiredDate.toISOString() : null,
    cep: t.cep,
    address: t.address,
    addressNumber: t.addressNumber,
    complement: t.complement,
    neighborhood: t.neighborhood,
    city: t.city,
    state: t.state,
    consent: t.consent,
    consentAt: t.consentAt ? t.consentAt.toISOString() : null,
    status: t.status,
    internalNotes: t.internalNotes,
    source: t.source,
    taskId: t.taskId,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    triageState: t.triageState,
    triageDueAt: t.triageDueAt ? t.triageDueAt.toISOString() : null,
    triagedAt: t.triagedAt ? t.triagedAt.toISOString() : null,
    technicalAnalysis: t.technicalAnalysis,
    estimatedMinutes: t.estimatedMinutes,
    hourlyRateCentsSnapshot: t.hourlyRateCentsSnapshot,
    estimatedAmountCents: t.estimatedAmountCents,
    billableAmountCents: billableAmountCents(t),
    billable: t.billable,
    billingReason: t.billingReason,
    exposureAtTriageCents: t.exposureAtTriageCents,
    exposureLimitCentsSnapshot: t.exposureLimitCentsSnapshot,
    requiresClientApproval: t.requiresClientApproval,
    clientDecisionAt: t.clientDecisionAt
      ? t.clientDecisionAt.toISOString()
      : null,
    projectReference: t.projectReference,
    projectPlanId: t.projectPlanId,
    requestedProjectPlanId: t.requestedProjectPlanId,
    projectLinkState: t.projectLinkState,
    projectLinkRequestedAt: t.projectLinkRequestedAt
      ? t.projectLinkRequestedAt.toISOString()
      : null,
    projectLinkDecisionAt: t.projectLinkDecisionAt
      ? t.projectLinkDecisionAt.toISOString()
      : null,
    projectLinkReason: t.projectLinkReason,
    projectStageCodeAtLink: t.projectStageCodeAtLink,
    workKind: t.workKind,
    billingKind: t.billingKind,
    complementaryHoursRequired: t.complementaryHoursRequired,
  };
}

/**
 * Projetos do select do portal PÚBLICO, no MESMO tenant em que os chamados
 * públicos são criados — o que aparece no select é exatamente o que
 * `createTicket` aceita resolver.
 */
export function listTicketPortalProjectsForSpace(
  space: string,
): Promise<TicketPortalProjectDTO[]> {
  return listTicketPortalProjects({ tenantId: TENANT_ID, space });
}

/** Código exibível a partir do prefixo do espaço e do número sequencial. */
function buildCode(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(4, "0")}`;
}

/**
 * Cria um chamado e devolve o registro completo (para o e-mail) + o DTO curto
 * de sucesso. O número é sequencial por espaço, gerado dentro de uma transação
 * para evitar colisão. `consentAt` é gravado quando o solicitante autoriza.
 */
export async function createTicket(
  input: PublicTicketInput,
  opts: {
    source?: "public" | "panel";
    createdById?: string;
    /** Evidências enviadas junto da abertura. Já validadas pela rota
     *  (`rejectAttachmentSet`) — aqui só se grava. */
    attachments?: File[];
  } = {},
): Promise<{ ticket: Ticket; created: TicketCreatedDTO }> {
  const cfg = getTicketForm(input.space);
  const prefix = cfg?.codePrefix ?? "OS";

  const subject =
    input.subject?.trim() ||
    [
      cfg ? cfg.types.find((x) => x.value === input.type)?.label : null,
      input.category
        ? cfg?.categories.find((x) => x.value === input.category)?.label
        : null,
    ]
      .filter(Boolean)
      .join(" · ") ||
    "Chamado";

  // Projeto escolhido no portal: só vale se a referência ainda aponta para um
  // projeto liberado e em Beta/garantia válida NESTE tenant/espaço. Id
  // interno, referência de outro espaço ou projeto que saiu do Beta resolvem
  // para null — o chamado abre normalmente, sem pedido de vínculo.
  const requestedProject = input.projectRef
    ? await resolveTicketPortalProject({
        tenantId: TENANT_ID,
        space: input.space,
        ref: input.projectRef,
      })
    : null;

  // SLA da triagem: prazo calculado na ABERTURA e congelado. Mudar o SLA na
  // configuração depois não reagenda chamado já aberto — a promessa feita a
  // quem abriu foi a da época.
  const settings = await getPricingSettings(input.space);

  // Anexos vão para o volume ANTES da transação, e as linhas entram DENTRO
  // dela. A ordem importa: gravar arquivo depois do commit significaria que
  // uma falha de disco deixa o ticket sem a evidência que a pessoa anexou,
  // em silêncio. Assim, o pior caso é arquivo órfão no volume — desperdício,
  // não perda —, e ele é limpo no catch abaixo.
  const salvos = [] as {
    fileName: string;
    filePath: string;
    mimeType: string;
    size: number;
  }[];
  for (const file of opts.attachments ?? []) {
    salvos.push(await saveUpload(file, `tickets/${input.space}`));
  }

  let ticket;
  try {
    ticket = await prisma.$transaction(async (tx) => {
      // Sequencial por espaço: `max(number) + 1` só é seguro sob lock. Sem
      // ele, duas aberturas simultâneas leem o MESMO máximo, tentam o mesmo
      // número e a unique (tenantId, space, number) derruba uma das duas —
      // quem abriu o chamado veria um 500 por azar de milissegundo. Mesmo
      // idioma de advisory lock de `ensureTicketTask` e do resto do módulo.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ticket-number:${TENANT_ID}:${input.space}`})::bigint)`;

      const last = await tx.ticket.findFirst({
        where: { tenantId: TENANT_ID, space: input.space },
        orderBy: { number: "desc" },
        select: { number: true },
      });
      const number = (last?.number ?? 0) + 1;
      const now = new Date();

      // Protocolo/OS: sequencial por TENANT e ANO, sob o seu próprio advisory
      // lock (ver protocol.ts). É o número que vai ao solicitante; `code`
      // continua sendo a identidade interna por espaço. Os dois locks são
      // tomados na MESMA transação e sempre nesta ordem (número → protocolo),
      // para duas aberturas simultâneas nunca se cruzarem em deadlock.
      const os = await nextProtocol(tx, TENANT_ID, now);

      const created = await tx.ticket.create({
        data: {
          tenantId: TENANT_ID,
          space: input.space,
          number,
          code: buildCode(prefix, number),
          protocol: os.protocol,
          protocolYear: os.protocolYear,
          protocolSeq: os.protocolSeq,
          // Resposta do solicitante a "consegue continuar trabalhando?".
          // Insumo de prioridade e fila; nunca decisão — quem decide é a
          // triagem, mesma regra de `priorityRequested`.
          workImpact: input.workImpact ?? null,
          triageDueAt: triageDueAt(now, settings.ticketTriageSlaHours),
          // Texto livre digitado por quem abriu. NUNCA vira vínculo: o público
          // não envia projectPlanId confiável (ver validation.ts).
          // Com projeto escolhido no portal, guarda o NOME exibido naquele
          // momento (snapshot legível mesmo se o projeto mudar de nome).
          projectReference: requestedProject
            ? requestedProject.name
            : (input.projectReference ?? null),
          // Indicou relação com projeto → PEDIDO aguardando análise. É o que
          // trava a triagem até alguém de dentro aprovar ou rejeitar. Escolher
          // um projeto no select NUNCA grava `projectPlanId` (vínculo aprovado)
          // nem mexe em cobrança: guarda só qual projeto foi indicado.
          ...(requestedProject
            ? {
                projectLinkState: "REQUESTED" as const,
                projectLinkRequestedAt: now,
                requestedProjectPlanId: requestedProject.id,
              }
            : requestsProjectLink(input)
              ? {
                  projectLinkState: "REQUESTED" as const,
                  projectLinkRequestedAt: now,
                }
              : {}),
          type: input.type,
          category: input.category ?? null,
          subject,
          description: input.description ?? null,
          requesterName: input.requesterName,
          requesterEmail: input.requesterEmail,
          requesterPhone: input.requesterPhone ?? null,
          priority: input.priority,
          priorityRequested: input.priority,
          desiredDate: input.desiredDate
            ? new Date(`${input.desiredDate}T12:00:00`)
            : null,
          cep: input.cep ?? null,
          address: input.address ?? null,
          addressNumber: input.addressNumber ?? null,
          complement: input.complement ?? null,
          neighborhood: input.neighborhood ?? null,
          city: input.city ?? null,
          state: input.state ?? null,
          consent: input.consent,
          consentAt: input.consent ? new Date() : null,
          source: opts.source ?? "public",
          createdById: opts.createdById ?? null,
        },
      });

      // Task 1:1 automática — MESMA transação: se a criação da Task falhar,
      // o Ticket inteiro também não é persistido (rollback), nunca sobra um
      // Ticket sem Task por causa de uma falha aqui. Ticket recém-criado
      // dentro desta transação não pode ser referenciado por outra chamada
      // concorrente ainda (nem existe fora daqui até o commit) — sem risco de
      // corrida, então nenhum advisory lock é necessário neste caminho
      // (diferente de `ensureTicketTask`, que opera sobre um Ticket já
      // existente e pode ser chamada concorrentemente).
      const status = getSpace(created.space).board.defaultStatus;
      const position = await tx.task.count({
        where: {
          tenantId: created.tenantId,
          space: created.space,
          status,
          deletedAt: null,
        },
      });
      const task = await tx.task.create({
        data: ticketTaskCreateData(created, status, position),
        select: { id: true },
      });

      if (salvos.length) {
        await tx.ticketAttachment.createMany({
          data: salvos.map((f) => ({ ...f, ticketId: created.id })),
        });
      }

      return tx.ticket.update({
        where: { id: created.id },
        data: { taskId: task.id },
      });
    });
  } catch (err) {
    // A transação caiu: os arquivos já no volume não pertencem a ticket
    // nenhum. Remover é best-effort — falhar aqui não pode mascarar o erro
    // real, que é o que sobe.
    for (const f of salvos) {
      await deleteUpload(f.filePath).catch(() => {});
    }
    throw err;
  }

  return {
    ticket,
    created: {
      id: ticket.id,
      code: ticket.code,
      number: ticket.number,
      // O número que o solicitante guarda e cita. `code` continua indo
      // junto porque é a identidade interna usada no painel.
      protocol: displayProtocol(ticket),
    },
  };
}

/**
 * Garante que um chamado tem uma Task vinculada — idempotente e seguro sob
 * concorrência real (advisory lock, mesmo idioma de `acquireTaskStatusLock`
 * em lib/tarefas/repository.ts e `consumeTelegramLinkCode` em
 * lib/telegram/link.ts): chamadas concorrentes ou repetidas (retry, duplo
 * clique no botão "Criar tarefa") NUNCA criam 2 Tasks pro mesmo chamado.
 * Se o chamado já tem `taskId`, é um no-op (devolve o estado atual, sem
 * criar nada) — é isso que torna "Criar tarefa" seguro pra chamar de novo
 * num chamado que já tem tarefa.
 *
 * Escopado pelo espaço ATIVO (mesmo padrão de getTicket/updateTicket) —
 * um admin no espaço A não consegue disparar isso pra um chamado do espaço B
 * mesmo sabendo o id.
 */
export async function ensureTicketTask(
  id: string,
  actorId?: string,
): Promise<TicketDTO> {
  const space = await getActiveSpaceId();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ticket-task:${id}`})::bigint)`;

    const ticket = await tx.ticket.findFirst({
      where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    });
    if (!ticket) throw new NotFoundError("Chamado não encontrado");

    if (ticket.taskId) {
      // Já tem tarefa — idempotente, devolve como está sem criar nada.
      return toTicketDTO(ticket);
    }

    const status = getSpace(ticket.space).board.defaultStatus;
    const position = await tx.task.count({
      where: {
        tenantId: ticket.tenantId,
        space: ticket.space,
        status,
        deletedAt: null,
      },
    });
    const task = await tx.task.create({
      data: {
        ...ticketTaskCreateData(ticket, status, position),
        createdById: actorId ?? null,
      },
      select: { id: true },
    });

    const updated = await tx.ticket.update({
      where: { id: ticket.id },
      data: { taskId: task.id },
    });
    return toTicketDTO(updated);
  });
}

/**
 * Estados que ocupam exposição: chamado faturável já triado e ainda em
 * aberto. PENDING_TRIAGE fica de fora porque nem tem estimativa; REJECTED
 * fica de fora porque não será executado.
 */
const EXPOSURE_TRIAGE_STATES = [
  "READY",
  "AWAITING_CLIENT_APPROVAL",
  "APPROVED",
] as const;

/** Encerrados não ocupam exposição — o trabalho já saiu da fila. */
const CLOSED_TICKET_STATUSES = ["RESOLVED", "CLOSED", "CANCELLED"] as const;

/**
 * Soma o valor ESTIMADO dos chamados faturáveis em aberto do espaço.
 *
 * Garantia e bug de projeto ficam fora por CONSTRUÇÃO (só `BILLABLE` entra),
 * não por lista de exceção — a decisão de faturabilidade vem antes do
 * cálculo financeiro, nunca depois.
 */
export async function openTicketExposureCents(
  tx: Prisma.TransactionClient,
  space: string,
  excludeTicketId?: string,
): Promise<number> {
  const agg = await tx.ticket.aggregate({
    _sum: { estimatedAmountCents: true },
    where: {
      tenantId: TENANT_ID,
      space,
      deletedAt: null,
      // Lê `billingKind`, a fonte de verdade da faturabilidade (Fase C1) —
      // não o booleano projetado. Garantia e bug de projeto ficam fora por
      // construção: nenhum deles é BILLABLE.
      billingKind: "BILLABLE",
      triageState: { in: [...EXPOSURE_TRIAGE_STATES] },
      status: { notIn: [...CLOSED_TICKET_STATUSES] },
      ...(excludeTicketId ? { id: { not: excludeTicketId } } : {}),
    },
  });
  return agg._sum.estimatedAmountCents ?? 0;
}

/**
 * Saldo da reserva do Beta de um projeto.
 *
 * Soma `Task.trackedSeconds` das Tasks dos chamados que têm vínculo
 * APROVADO, são BUG e foram vinculados na etapa BETA. Nunca uma coluna com o
 * total: soma redundante divergiria do primeiro lançamento de tempo
 * corrigido.
 *
 * `excludeTicketId` tira o próprio chamado da conta quando a pergunta é "a
 * estimativa DELE cabe no que sobrou" — senão as horas dele contariam duas
 * vezes, no consumo e na estimativa.
 *
 * Mora aqui, e não em `project-link-repository.ts`, porque a triagem também
 * precisa dela e aquele arquivo já importa deste — o contrário criaria ciclo.
 */
export async function betaReserveForProject(
  tx: Prisma.TransactionClient,
  input: {
    projectPlanId: string;
    reserveMinutes: number | null;
    excludeTicketId?: string;
  },
): Promise<BetaReserve> {
  const bugTickets = await tx.ticket.findMany({
    where: {
      projectPlanId: input.projectPlanId,
      projectLinkState: "APPROVED",
      workKind: "BUG",
      projectStageCodeAtLink: "BETA",
      deletedAt: null,
      taskId: { not: null },
      ...(input.excludeTicketId ? { id: { not: input.excludeTicketId } } : {}),
    },
    select: { taskId: true },
  });
  const taskIds = bugTickets
    .map((t) => t.taskId)
    .filter((v): v is string => Boolean(v));

  const agg = taskIds.length
    ? await tx.task.aggregate({
        _sum: { trackedSeconds: true },
        where: { id: { in: taskIds } },
      })
    : { _sum: { trackedSeconds: 0 } };

  return betaReserveBalance({
    reserveMinutes: input.reserveMinutes,
    bugTrackedSeconds: agg._sum.trackedSeconds ?? 0,
  });
}

export interface TriageTicketInput {
  priority: Priority;
  estimatedMinutes: number;
  technicalAnalysis: string;
  billable: boolean;
  billingReason?: string | null;
  internalNotes?: string | null;
}

export interface TriageTicketResult {
  ticket: TicketDTO;
  decision: ExposureDecision;
  /**
   * Por que o chamado precisa (ou não) de aval, e de que natureza. Quem
   * monta o e-mail depende disto: um chamado parado por limite financeiro
   * num espaço com aprovação DESATIVADA não pode ser anunciado como
   * liberado só porque a configuração diz "dispensar".
   */
  approvalNeed: ApprovalNeed;
  /** A modalidade que valeu nesta triagem — a mesma gravada no snapshot. */
  approvalMode: TicketApprovalMode;
  /**
   * Aprovador cadastrado no espaço, ou `null` quando não há.
   *
   * Quem autoriza gasto é muitas vezes alguém do cliente sem conta no
   * painel. Sem cadastro, o pedido continua indo ao solicitante — o
   * comportamento de sempre.
   */
  approverEmail: string | null;
  /** Token CRU do link de aprovação — só quando exige aprovação. Nunca logar. */
  approvalToken: string | null;
}

/** Erro de configuração ausente, para a rota traduzir em 400 com instrução. */
export class MissingHourlyRateError extends BadRequestError {
  constructor() {
    super(
      "Configure o valor/hora da MyFamily em Configurações → Precificação antes de concluir a triagem como faturável.",
    );
  }
}

/**
 * Conclui a triagem: congela taxa e estimativa, calcula a exposição e decide
 * se a execução precisa do aval do solicitante.
 *
 * O advisory lock é por (tenant, espaço), não por chamado: o recurso
 * disputado é a EXPOSIÇÃO do espaço. Sem ele, duas triagens simultâneas
 * leriam a mesma exposição de R$ 1.800 e ambas concluiriam que cabem sob o
 * limite de R$ 2.000 — as duas passariam sem aprovação e o teto seria furado
 * sem ninguém errar sozinho.
 *
 * Não envia e-mail: quem chama faz isso depois do commit, best-effort. Assim
 * uma falha de SMTP nunca desfaz a triagem.
 */
export async function triageTicket(
  id: string,
  input: TriageTicketInput,
  actorId?: string,
): Promise<TriageTicketResult> {
  const space = await getActiveSpaceId();
  const settings = await getPricingSettings(space);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ticket-exposure:${TENANT_ID}:${space}`})::bigint)`;

    const ticket = await tx.ticket.findFirst({
      where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    });
    if (!ticket) throw new NotFoundError("Chamado não encontrado");
    if (ticket.triageState !== "PENDING_TRIAGE") {
      throw new ConflictError(
        "Este chamado já passou pela triagem. Reabrir a decisão é uma ação separada.",
      );
    }
    // Vínculo com projeto primeiro, triagem depois. A triagem calcula a
    // cobrança e envia o único e-mail ao solicitante; concluí-la antes
    // mandaria pedido de aprovação para uma correção que seria gratuita.
    if (projectLinkBlocksTriage(ticket)) {
      throw new ConflictError(PROJECT_LINK_PENDING_MESSAGE);
    }

    // Vínculo com projeto já APROVADO manda na faturabilidade: a triagem
    // define estimativa e prioridade, mas não desfaz a gratuidade de um bug
    // de Beta/garantia marcando faturável por cima (nem torna gratuita uma
    // melhoria). Sem vínculo aprovado, vale o que o responsável marcou.
    const triageKind = input.billable ? "BILLABLE" : "NON_BILLABLE_OTHER";
    const billingKind =
      ticket.projectLinkState === "APPROVED"
        ? classifyTicketBilling({
            workKind: ticket.workKind,
            stageCodeAtLink: ticket.projectStageCodeAtLink,
            linkApproved: true,
            // A etapa foi congelada no vínculo, e WARRANTY só é congelada com
            // a garantia válida naquele momento: decisão tomada não expira.
            warrantyActive: ticket.projectStageCodeAtLink === "WARRANTY",
            fallback: triageKind,
          })
        : triageKind;
    const billable = billingKind === "BILLABLE";

    // Faturável exige taxa configurada. Nunca cair em zero: cobrar R$ 0 por
    // esquecimento de cadastro é pior do que recusar a operação.
    let hourlyRateCents: number | null = null;
    if (billable) {
      const resolved = await resolveBillableRate({ space, at: new Date() });
      if (!resolved) throw new MissingHourlyRateError();
      hourlyRateCents = resolved.rate.billableCentsPerHour;
    }

    const amountCents = hourlyRateCents
      ? estimatedAmountCents(input.estimatedMinutes, hourlyRateCents)
      : 0;

    // Só chamado faturável consome e enxerga o limite.
    const currentExposure = billable
      ? await openTicketExposureCents(tx, space, id)
      : 0;
    const decision = decideExposure({
      currentExposureCents: currentExposure,
      ticketAmountCents: amountCents,
      limitCents: settings.ticketOpenExposureLimitCents,
    });

    // A modalidade do espaço é lida DENTRO da transação, sob o mesmo lock
    // que já serializa a exposição: o snapshot `approvalModeAtTriage`
    // gravado logo abaixo precisa ser exatamente o estado que valeu NESTA
    // decisão. Lido fora, alguém podendo trocar a configuração no meio
    // faria a decisão e o snapshot contarem histórias diferentes — e é o
    // snapshot que impede efeito retroativo depois.
    const approverConfig = await tx.ticketApproverConfig.findUnique({
      where: { tenantId_space: { tenantId: TENANT_ID, space } },
      select: { requireExternalApproval: true, primaryEmail: true },
    });
    const approvalMode: TicketApprovalMode =
      resolveApprovalMode(approverConfig);
    // `decision.requiresClientApproval` é o gate FINANCEIRO (passou do
    // limite). Quem cruza isso com a modalidade do espaço é
    // `decideApprovalNeed` — e lá o limite vence a configuração, porque
    // desativar a aprovação externa é escolha sobre fluxo, não permissão
    // para estourar a exposição em aberto.
    const need: ApprovalNeed = decideApprovalNeed({
      mode: approvalMode,
      billingKind,
      exceedsExposureLimit: decision.requiresClientApproval,
    });
    const requiresApproval = need.requiresApproval;

    // Bug do Beta vinculado antes da triagem: só agora há estimativa para
    // comparar com a reserva. Marcador, não cobrança — segue não faturável.
    let complementaryHoursRequired = false;
    if (billingKind === "NON_BILLABLE_PROJECT" && ticket.projectPlanId) {
      const betaStage = await tx.projectPlanStage.findFirst({
        where: {
          projectPlanId: ticket.projectPlanId,
          tenantId: TENANT_ID,
          space,
          code: "BETA",
          deletedAt: null,
        },
        select: { estimatedMinutes: true },
      });
      const reserve = await betaReserveForProject(tx, {
        projectPlanId: ticket.projectPlanId,
        reserveMinutes: betaStage?.estimatedMinutes ?? null,
        excludeTicketId: id,
      });
      complementaryHoursRequired = checkBugAgainstReserve({
        reserve,
        estimatedMinutes: input.estimatedMinutes,
      }).complementaryHoursRequired;
    }

    const now = new Date();
    const updated = await tx.ticket.update({
      where: { id },
      data: {
        priority: input.priority,
        estimatedMinutes: input.estimatedMinutes,
        technicalAnalysis: input.technicalAnalysis,
        // Os dois campos SEMPRE juntos, por uma função só: `billingKind` é a
        // verdade (com motivo), `billable` é a projeção que o índice de
        // exposição usa. Escrever um sem o outro os faria divergir.
        ...billingFieldsFor(billingKind),
        billingReason: input.billingReason ?? null,
        billingDecisionAt: now,
        billingDecisionById: actorId ?? null,
        hourlyRateCentsSnapshot: hourlyRateCents,
        estimatedAmountCents: billable ? amountCents : null,
        exposureAtTriageCents: billable ? decision.currentExposureCents : null,
        exposureLimitCentsSnapshot: billable ? decision.limitCents : null,
        requiresClientApproval: requiresApproval,
        // Snapshot da modalidade, na MESMA escrita da decisão que ela
        // produziu. É ele que cumpre "alterar a configuração não libera nem
        // cancela retroativamente": nada aqui é recalculado depois.
        approvalModeAtTriage: approvalMode,
        complementaryHoursRequired,
        triageState: triageOutcomeFor(need),
        triagedAt: now,
        triagedById: actorId ?? null,
        ...(input.internalNotes !== undefined
          ? { internalNotes: input.internalNotes }
          : {}),
      },
    });

    const approvalToken = requiresApproval
      ? await createApprovalToken(tx, {
          ticketId: id,
          createdById: actorId ?? null,
          now,
        })
      : null;

    return {
      ticket: toTicketDTO(updated),
      decision: { ...decision, requiresClientApproval: requiresApproval },
      approvalNeed: need,
      approvalMode,
      // Vem da MESMA leitura que decidiu a modalidade, dentro da transação:
      // reler depois poderia pegar uma configuração já alterada e mandar o
      // pedido para um endereço que não é o que valeu nesta decisão.
      approverEmail: approverConfig?.primaryEmail ?? null,
      approvalToken,
    };
  });
}

export type ClientDecision = "APPROVED" | "REJECTED";

export interface ApplyClientDecisionInput {
  token: string;
  decision: ClientDecision;
  ip?: string | null;
  userAgent?: string | null;
}

export type ApplyClientDecisionResult =
  | { outcome: "APPLIED"; ticket: TicketDTO; decision: ClientDecision }
  | { outcome: "ALREADY_USED" | "EXPIRED" | "NOT_FOUND" | "SUPERSEDED" };

/**
 * Aplica a decisão do solicitante a partir do token do e-mail.
 *
 * O token é consumido ANTES da gravação, na mesma transação: se a gravação
 * falhar, o consumo volta atrás junto e o link continua válido. O contrário
 * — gravar e depois consumir — deixaria o link vivo depois de uma decisão já
 * aplicada.
 *
 * Aprovar apenas LIBERA a execução: não inicia timer nem move a Task para
 * IN_PROGRESS. Quem executa decide quando começar.
 */
export async function applyClientDecision(
  input: ApplyClientDecisionInput,
): Promise<ApplyClientDecisionResult> {
  return prisma.$transaction(async (tx) => {
    const lookup = await consumeApprovalToken(tx, input.token);
    if (lookup.state !== "VALID" || !lookup.ticketId) {
      return { outcome: lookup.state === "VALID" ? "NOT_FOUND" : lookup.state };
    }

    const ticket = await tx.ticket.findFirst({
      where: { id: lookup.ticketId, deletedAt: null },
    });
    if (!ticket) return { outcome: "NOT_FOUND" };
    if (ticket.triageState !== "AWAITING_CLIENT_APPROVAL") {
      // Token válido mas o chamado saiu do estado de espera (cancelado,
      // retriado). Não force uma transição que ninguém pediu.
      return { outcome: "ALREADY_USED" };
    }

    const updated = await tx.ticket.update({
      where: { id: ticket.id },
      data: {
        triageState: input.decision,
        clientDecisionAt: new Date(),
        clientDecisionIp: input.ip ?? null,
        clientDecisionUserAgent: input.userAgent ?? null,
      },
    });
    return {
      outcome: "APPLIED",
      ticket: toTicketDTO(updated),
      decision: input.decision,
    };
  });
}

/** Trilha do chamado — reaproveita a trilha comercial (que já sanitiza PII). */
export async function logTicketEvent(input: {
  space: string;
  ticketId: string;
  type: Parameters<typeof logCommercialEvent>[0]["type"];
  message: string;
  userId?: string | null;
  metadata?: Prisma.InputJsonValue;
}): Promise<void> {
  await logCommercialEvent({
    space: input.space,
    ticketId: input.ticketId,
    type: input.type,
    message: input.message,
    userId: input.userId ?? null,
    metadata: input.metadata,
  });
}

export async function listTickets(
  filters: TicketListFilters = {},
): Promise<TicketDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.TicketWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.status) where.status = filters.status;
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { code: { contains: q, mode: "insensitive" } },
      { subject: { contains: q, mode: "insensitive" } },
      { requesterName: { contains: q, mode: "insensitive" } },
      { requesterEmail: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
    ];
  }
  const rows = await prisma.ticket.findMany({
    where,
    orderBy: { number: "desc" },
    take: 300,
  });
  return rows.map(toTicketDTO);
}

/** Detalhe do chamado + resumo da Task vinculada (se houver) — 1 registro,
 *  então o join/segunda query aqui não é N+1 (ver nota em TicketDetailDTO). */
/**
 * Um anexo, para download — SEMPRE alcançado pelo ticket.
 *
 * A consulta casa `id` do anexo E `ticketId`, e o ticket é conferido por
 * tenant, espaço ativo e soft delete. Isso é o que impede alguém de trocar o
 * id na URL e baixar a evidência de um ticket de outro espaço ou de outro
 * inquilino: o anexo sozinho nunca é endereçável.
 *
 * Devolve `null` — não "proibido" — quando não bate. Um 403 já contaria que
 * aquele anexo existe em algum lugar.
 */
export async function getTicketAttachmentForDownload(
  ticketId: string,
  attachmentId: string,
): Promise<{ fileName: string; filePath: string } | null> {
  const space = await getActiveSpaceId();
  const anexo = await prisma.ticketAttachment.findFirst({
    where: {
      id: attachmentId,
      ticketId,
      ticket: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
      },
    },
    select: { fileName: true, filePath: true },
  });
  return anexo ?? null;
}

export async function getTicket(id: string): Promise<TicketDetailDTO | null> {
  const space = await getActiveSpaceId();
  const t = await prisma.ticket.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
  });
  if (!t) return null;

  let task: TicketTaskSummaryDTO | null = null;
  if (t.taskId) {
    const row = await prisma.task.findUnique({
      where: { id: t.taskId },
      select: {
        id: true,
        title: true,
        status: true,
        trackedSeconds: true,
        assignee: { select: { name: true } },
      },
    });
    task = row
      ? {
          id: row.id,
          title: row.title,
          status: row.status,
          assigneeName: row.assignee?.name ?? null,
          trackedSeconds: row.trackedSeconds,
        }
      : null;
  }

  // Projeto ORIGINADO por este chamado (≠ projeto de correção). Mesmo
  // tenant/espaço; projeto apagado não é oferecido para abrir.
  const originated = await prisma.projectPlan.findFirst({
    where: {
      originTicketId: t.id,
      tenantId: TENANT_ID,
      space,
      deletedAt: null,
    },
    select: { id: true, name: true },
  });

  // Anexos da abertura. `filePath` fica de fora do DTO de propósito — ver
  // `TicketAttachmentDTO`: o caminho no volume é detalhe interno.
  const anexos = await prisma.ticketAttachment.findMany({
    where: { ticketId: t.id },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      size: true,
      createdAt: true,
    },
  });

  return {
    ...toTicketDTO(t),
    task,
    originatedProject: originated,
    attachments: anexos.map((a) => ({
      id: a.id,
      fileName: a.fileName,
      // O tipo mostrado é o NOSSO, derivado da extensão — o gravado veio do
      // navegador de quem enviou e não é autoridade sobre nada.
      mimeType: safeContentType(a.fileName),
      size: a.size,
      createdAt: a.createdAt.toISOString(),
      canPreview: canPreview(a.fileName),
    })),
  };
}

export async function updateTicket(
  id: string,
  input: UpdateTicketInput,
): Promise<TicketDTO> {
  const space = await getActiveSpaceId();
  const existing = await prisma.ticket.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Chamado não encontrado");
  const t = await prisma.ticket.update({
    where: { id },
    data: {
      ...(input.status ? { status: input.status } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.internalNotes !== undefined
        ? { internalNotes: input.internalNotes ?? null }
        : {}),
      ...(input.subject !== undefined
        ? { subject: input.subject ?? null }
        : {}),
    },
  });
  return toTicketDTO(t);
}

export async function softDeleteTicket(id: string): Promise<void> {
  const space = await getActiveSpaceId();
  const existing = await prisma.ticket.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Chamado não encontrado");
  await prisma.ticket.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

export async function getTicketStats(): Promise<TicketStats> {
  const space = await getActiveSpaceId();
  const rows = await prisma.ticket.groupBy({
    by: ["status"],
    where: { tenantId: TENANT_ID, space, deletedAt: null },
    _count: { _all: true },
  });
  const count = (s: string) =>
    rows.find((r) => r.status === s)?._count._all ?? 0;
  const open = count("OPEN");
  const active = open + count("IN_PROGRESS") + count("WAITING");
  const resolved = count("RESOLVED") + count("CLOSED");
  const total = rows.reduce((sum, r) => sum + r._count._all, 0);
  return { total, open, active, resolved };
}
