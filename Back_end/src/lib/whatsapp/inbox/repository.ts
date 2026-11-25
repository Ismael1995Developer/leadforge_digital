import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import type { AuthUser } from "@backend/lib/auth-guard";
import type { SpaceId } from "@backend/lib/spaces/config";
import type {
  WaBusinessDay,
  WaChat,
  WaInboxAgent,
  WaInboxConversation,
  WaInboxDetails,
  WaInboxEvent,
  WaInboxNote,
  WaInboxSettings,
  WaInboxStatus,
  WaInboxTag,
  WaMessage,
} from "../types";
import { resolveTenantIdForChannelAccount } from "@backend/lib/tenant/context";
import { getDefaultDepartment } from "../departments/repository";
import { normalizeDepartment } from "../departments/slug";
import { isGroupJid } from "../ui";
import { slaOnInbound, slaOnOutbound } from "./sla";

/**
 * Janela que separa tráfego ao vivo de backfill de histórico. Uma mensagem
 * mais antiga que isto não move a fila nem dispara resposta de ausência — o
 * webhook de sync recebe os dois tipos pelo mesmo caminho (ver
 * Front_End/src/app/api/whatsapp-webhooks/wa-sync/route.ts).
 */
export const RECENT_INBOUND_WINDOW_MS = 5 * 60 * 1000;
const AWAY_COOLDOWN_MS = 12 * 60 * 60 * 1000;

export const WA_INBOX_STATUSES: WaInboxStatus[] = [
  "novo",
  "aguardando",
  "em_atendimento",
  "pendente",
  "encerrado",
];

export const DEFAULT_DEPARTMENTS = ["comercial", "suporte", "financeiro"];

const DEFAULT_BUSINESS_HOURS: WaBusinessDay[] = [
  { weekday: 0, enabled: false, start: "09:00", end: "18:00" },
  { weekday: 1, enabled: true, start: "09:00", end: "18:00" },
  { weekday: 2, enabled: true, start: "09:00", end: "18:00" },
  { weekday: 3, enabled: true, start: "09:00", end: "18:00" },
  { weekday: 4, enabled: true, start: "09:00", end: "18:00" },
  { weekday: 5, enabled: true, start: "09:00", end: "18:00" },
  { weekday: 6, enabled: false, start: "09:00", end: "12:00" },
];

const DEFAULT_AWAY_MESSAGE =
  "Ola! Recebemos sua mensagem fora do nosso horario de atendimento. Assim que o time voltar, seguimos por aqui.";

type InboxConversationRow = {
  id: string;
  space: string;
  chatJid: string;
  status: string;
  department: string;
  assigneeId: string | null;
  assigneeName: string | null;
  assignedAt: Date | null;
  assignedById: string | null;
  tagNames: string[];
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  firstInboundAt: Date | null;
  firstResponseAt: Date | null;
  firstResponseDueAt: Date | null;
  resolutionDueAt: Date | null;
  lastAwayAt: Date | null;
  closedAt: Date | null;
  reopenedCount: number;
  lastReopenedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type InboxNoteRow = {
  id: string;
  chatJid: string;
  authorId: string | null;
  authorName: string | null;
  text: string;
  createdAt: Date;
  updatedAt: Date;
  editedAt: Date | null;
};

type InboxTagRow = {
  id: string;
  name: string;
  color: string | null;
};

type InboxSettingsRow = {
  space: string;
  departments: string[];
  autoAssign: boolean;
  awayEnabled: boolean;
  awayMessage: string;
  timezone: string;
  businessHours: Prisma.JsonValue | null;
  firstResponseSlaMinutes: number;
  resolutionSlaMinutes: number;
};

export interface WaAwayReplyJob {
  account: SpaceId;
  jid: string;
  text: string;
  /** Reserva do cooldown gravada ANTES do envio — `releaseAwayReply` desfaz
   *  se o envio falhar. */
  conversationId: string;
  reservedAt: Date;
  previousAwayAt: Date | null;
}

function iso(date: Date | null | undefined): string | undefined {
  return date ? date.toISOString() : undefined;
}

function normalizeStatus(status: unknown): WaInboxStatus {
  if (
    typeof status !== "string" ||
    !WA_INBOX_STATUSES.includes(status as WaInboxStatus)
  ) {
    throw new BadRequestError("Status de atendimento invalido.");
  }
  return status as WaInboxStatus;
}

function normalizeTagName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .replace(/^#/, "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 36);
  return normalized || null;
}

function normalizeTagNames(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  for (const value of values) {
    const tag = normalizeTagName(value);
    if (tag) seen.add(tag);
  }
  return [...seen].slice(0, 12);
}

function normalizeSlaMinutes(
  value: number | undefined,
  max: number,
): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new BadRequestError("Prazo de SLA inválido.");
  }
  return value;
}

function toConversation(row: InboxConversationRow): WaInboxConversation {
  return {
    id: row.id,
    space: row.space,
    chatJid: row.chatJid,
    status: normalizeStatus(row.status),
    department: row.department,
    assigneeId: row.assigneeId ?? undefined,
    assigneeName: row.assigneeName ?? undefined,
    assignedAt: iso(row.assignedAt),
    assignedById: row.assignedById ?? undefined,
    tagNames: row.tagNames ?? [],
    lastInboundAt: iso(row.lastInboundAt),
    lastOutboundAt: iso(row.lastOutboundAt),
    firstInboundAt: iso(row.firstInboundAt),
    firstResponseAt: iso(row.firstResponseAt),
    firstResponseDueAt: iso(row.firstResponseDueAt),
    resolutionDueAt: iso(row.resolutionDueAt),
    lastAwayAt: iso(row.lastAwayAt),
    closedAt: iso(row.closedAt),
    reopenedCount: row.reopenedCount,
    lastReopenedAt: iso(row.lastReopenedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toNote(row: InboxNoteRow): WaInboxNote {
  return {
    id: row.id,
    chatJid: row.chatJid,
    authorId: row.authorId ?? undefined,
    authorName: row.authorName ?? undefined,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    editedAt: row.editedAt ? row.editedAt.toISOString() : undefined,
  };
}

/** Autor da nota ou admin — mesma regra pra editar e apagar. Pura, testável isolada. */
export function canModifyNote(
  note: { authorId: string | null | undefined },
  actor: Pick<AuthUser, "id" | "role">,
): boolean {
  return note.authorId === actor.id || actor.role === "admin";
}

function toTag(row: InboxTagRow): WaInboxTag {
  return {
    id: row.id,
    name: row.name,
    color: row.color ?? undefined,
  };
}

function normalizeBusinessHours(value: unknown): WaBusinessDay[] {
  if (!Array.isArray(value)) return DEFAULT_BUSINESS_HOURS;
  const days = value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const data = item as Partial<WaBusinessDay>;
      const weekday = Number(data.weekday);
      const start = typeof data.start === "string" ? data.start : "09:00";
      const end = typeof data.end === "string" ? data.end : "18:00";
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return null;
      return {
        weekday,
        enabled: Boolean(data.enabled),
        start: /^\d{2}:\d{2}$/.test(start) ? start : "09:00",
        end: /^\d{2}:\d{2}$/.test(end) ? end : "18:00",
      };
    })
    .filter((day): day is WaBusinessDay => Boolean(day));
  return days.length === 7 ? days : DEFAULT_BUSINESS_HOURS;
}

function parseMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0;
  return hours * 60 + minutes;
}

/**
 * Validação estrita do horário comercial enviado pelo usuário — usada só no
 * caminho de escrita (`updateInboxSettings`). Ao contrário de
 * `normalizeBusinessHours` (usada na leitura, sempre tolerante a dado antigo/
 * malformado), aqui um formato inválido vira erro 400 claro em vez de cair
 * silenciosamente nos defaults inteiros.
 */
const businessDaySchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    enabled: z.boolean(),
    start: z.string().regex(/^\d{2}:\d{2}$/, "Horário inválido (use HH:MM)."),
    end: z.string().regex(/^\d{2}:\d{2}$/, "Horário inválido (use HH:MM)."),
  })
  .refine(
    (day) => !day.enabled || parseMinutes(day.start) !== parseMinutes(day.end),
    { message: "Horário de início e fim não podem ser iguais." },
  );

const businessHoursSchema = z
  .array(businessDaySchema)
  .length(7, "Informe os 7 dias da semana.")
  .refine((days) => new Set(days.map((d) => d.weekday)).size === 7, {
    message: "Cada dia da semana deve aparecer uma única vez.",
  });

function validateBusinessHoursInput(value: unknown): WaBusinessDay[] {
  const result = businessHoursSchema.safeParse(value);
  if (!result.success) {
    throw new BadRequestError(
      result.error.issues[0]?.message ?? "Horário comercial inválido.",
    );
  }
  return result.data;
}

function toSettings(
  row: InboxSettingsRow | null | undefined,
  space: string,
): WaInboxSettings {
  return {
    space,
    departments:
      row?.departments && row.departments.length > 0
        ? row.departments
        : DEFAULT_DEPARTMENTS,
    autoAssign: row?.autoAssign ?? true,
    awayEnabled: row?.awayEnabled ?? false,
    awayMessage: row?.awayMessage || DEFAULT_AWAY_MESSAGE,
    timezone: row?.timezone || "America/Sao_Paulo",
    businessHours: normalizeBusinessHours(row?.businessHours),
    firstResponseSlaMinutes: row?.firstResponseSlaMinutes ?? 30,
    resolutionSlaMinutes: row?.resolutionSlaMinutes ?? 1440,
  };
}

export async function getInboxSettings(
  space: SpaceId,
): Promise<WaInboxSettings> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const row = await prisma.waInboxSettings.findUnique({
    where: { tenantId_space: { tenantId, space } },
  });
  return toSettings(row, space);
}

export async function updateInboxSettings(
  space: SpaceId,
  input: Partial<WaInboxSettings>,
): Promise<WaInboxSettings> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const departments =
    input.departments === undefined
      ? undefined
      : input.departments.map(normalizeDepartment).slice(0, 12);
  const firstResponseSlaMinutes = normalizeSlaMinutes(
    input.firstResponseSlaMinutes,
    10_080,
  );
  const resolutionSlaMinutes = normalizeSlaMinutes(
    input.resolutionSlaMinutes,
    525_600,
  );
  const updated = await prisma.waInboxSettings.upsert({
    where: { tenantId_space: { tenantId, space } },
    create: {
      tenantId,
      space,
      departments: departments?.length ? departments : DEFAULT_DEPARTMENTS,
      autoAssign: input.autoAssign ?? true,
      awayEnabled: input.awayEnabled ?? false,
      awayMessage: input.awayMessage?.trim() || DEFAULT_AWAY_MESSAGE,
      timezone: input.timezone?.trim() || "America/Sao_Paulo",
      businessHours: (input.businessHours
        ? validateBusinessHoursInput(input.businessHours)
        : DEFAULT_BUSINESS_HOURS) as unknown as Prisma.InputJsonValue,
      firstResponseSlaMinutes: firstResponseSlaMinutes ?? 30,
      resolutionSlaMinutes: resolutionSlaMinutes ?? 1440,
    },
    update: {
      departments,
      autoAssign: input.autoAssign,
      awayEnabled: input.awayEnabled,
      awayMessage:
        input.awayMessage === undefined
          ? undefined
          : input.awayMessage.trim() || DEFAULT_AWAY_MESSAGE,
      timezone: input.timezone?.trim(),
      businessHours:
        input.businessHours === undefined
          ? undefined
          : (validateBusinessHoursInput(
              input.businessHours,
            ) as unknown as Prisma.InputJsonValue),
      firstResponseSlaMinutes,
      resolutionSlaMinutes,
    },
  });
  return toSettings(updated, space);
}

export async function listInboxAgents(space: SpaceId): Promise<WaInboxAgent[]> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  return listInboxAgentsForTenant(space, tenantId);
}

async function listInboxAgentsForTenant(
  space: SpaceId,
  tenantId: string,
): Promise<WaInboxAgent[]> {
  const users = await prisma.user.findMany({
    where: {
      active: true,
      tenantMemberships: { some: { tenantId, active: true } },
      OR: [{ role: "admin" }, { whatsappSpaces: { has: space } }],
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, email: true },
  });
  return users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
  }));
}

async function leastLoadedAgent(
  space: SpaceId,
  tenantId: string,
): Promise<WaInboxAgent | null> {
  const agents = await listInboxAgentsForTenant(space, tenantId);
  if (agents.length === 0) return null;
  const loads = await prisma.waInboxConversation.groupBy({
    by: ["assigneeId"],
    where: {
      tenantId,
      space,
      assigneeId: { in: agents.map((a) => a.id) },
      status: { not: "encerrado" },
    },
    _count: { _all: true },
  });
  const loadById = new Map(
    loads.map((row) => [row.assigneeId, row._count._all]),
  );
  return [...agents].sort(
    (a, b) => (loadById.get(a.id) ?? 0) - (loadById.get(b.id) ?? 0),
  )[0];
}

async function resolveAgent(
  space: SpaceId,
  tenantId: string,
  assigneeId: string | null | undefined,
): Promise<WaInboxAgent | null> {
  if (!assigneeId) return null;
  const agents = await listInboxAgentsForTenant(space, tenantId);
  const agent = agents.find((a) => a.id === assigneeId);
  if (!agent) throw new BadRequestError("Atendente invalido para esta conta.");
  return agent;
}

async function createEvent(input: {
  tenantId: string;
  space: SpaceId;
  chatJid: string;
  type: string;
  actor?: AuthUser | null;
  payload?: Prisma.InputJsonValue;
}): Promise<void> {
  await prisma.waInboxEvent.create({
    data: {
      tenantId: input.tenantId,
      space: input.space,
      chatJid: input.chatJid,
      type: input.type,
      actorId: input.actor?.id,
      actorName: input.actor?.name ?? input.actor?.email ?? null,
      payload: input.payload ?? Prisma.JsonNull,
    },
  });
}

export async function ensureInboxConversation(
  space: SpaceId,
  chatJid: string,
): Promise<WaInboxConversation> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const existing = await prisma.waInboxConversation.findUnique({
    where: { tenantId_space_chatJid: { tenantId, space, chatJid } },
  });
  if (existing) return toConversation(existing);

  // Isolamento por Space (Atendimento) — só cria o registro de acompanhamento
  // pra um `chatJid` que É uma conversa de WhatsApp real desta conta
  // (tenantId+space). Sem isto, ler/editar detalhes de um jid arbitrário (ex.:
  // deep-link `?jid=` de outro espaço, ou string qualquer) criaria uma
  // conversa nova silenciosamente. 404 é a resposta segura — nunca revela se
  // o jid existe em OUTRO espaço, só que não existe NESTE.
  const chat = await prisma.waChat.findUnique({
    where: { tenantId_space_jid: { tenantId, space, jid: chatJid } },
    select: { id: true },
  });
  if (!chat) {
    throw new NotFoundError("Conversa não encontrada.");
  }

  const settings = await getInboxSettings(space);
  const agent = settings.autoAssign
    ? await leastLoadedAgent(space, tenantId)
    : null;
  const created = await prisma.waInboxConversation.upsert({
    where: { tenantId_space_chatJid: { tenantId, space, chatJid } },
    create: {
      tenantId,
      space,
      chatJid,
      status: "novo",
      department:
        (await getDefaultDepartment(space))?.slug ??
        settings.departments[0] ??
        "comercial",
      assigneeId: agent?.id,
      assigneeName: agent?.name,
      assignedAt: agent ? new Date() : null,
    },
    update: {},
  });
  if (agent) {
    await createEvent({
      tenantId,
      space,
      chatJid,
      type: "auto_assign",
      payload: { assigneeId: agent.id, assigneeName: agent.name },
    });
  }
  return toConversation(created);
}

export async function touchInboxOnChat(
  space: SpaceId,
  chat: WaChat,
): Promise<void> {
  if (!chat.id) return;
  await ensureInboxConversation(space, chat.id);
}

export async function touchInboxOnMessage(
  space: SpaceId,
  message: WaMessage,
): Promise<WaAwayReplyJob | null> {
  if (!message.chatId) return null;
  const conversation = await ensureInboxConversation(space, message.chatId);
  const now = new Date();
  const messageAt = new Date(message.timestamp * 1000);
  const incoming = !message.fromMe;
  const settings = await getInboxSettings(space);
  const slaState = {
    firstInboundAt: conversation.firstInboundAt
      ? new Date(conversation.firstInboundAt)
      : null,
    firstResponseAt: conversation.firstResponseAt
      ? new Date(conversation.firstResponseAt)
      : null,
    firstResponseDueAt: conversation.firstResponseDueAt
      ? new Date(conversation.firstResponseDueAt)
      : null,
    resolutionDueAt: conversation.resolutionDueAt
      ? new Date(conversation.resolutionDueAt)
      : null,
    closedAt: conversation.closedAt ? new Date(conversation.closedAt) : null,
  };
  const slaPatch = incoming
    ? slaOnInbound(slaState, messageAt, settings)
    : slaOnOutbound(slaState, messageAt);
  const reopened = incoming && conversation.status === "encerrado";
  const data: Prisma.WaInboxConversationUpdateInput = incoming
    ? {
        lastInboundAt: messageAt,
        status: reopened ? "novo" : undefined,
        closedAt: reopened ? null : undefined,
        reopenedCount: reopened ? { increment: 1 } : undefined,
        lastReopenedAt: reopened ? messageAt : undefined,
        ...slaPatch,
      }
    : {
        lastOutboundAt: messageAt,
        status: conversation.status === "novo" ? "em_atendimento" : undefined,
        ...slaPatch,
      };

  await prisma.waInboxConversation.update({
    where: { id: conversation.id },
    data,
  });

  if (reopened) {
    const tenantId = await resolveTenantIdForChannelAccount(space);
    await createEvent({
      tenantId,
      space,
      chatJid: message.chatId,
      type: "reopened",
      payload: { messageAt: messageAt.toISOString() },
    });
  }

  // Ausência é resposta a UMA pessoa: em grupo ela sairia para todos os
  // participantes (a resposta automática do gateway já ignora grupos).
  // Mensagem que chegou sem decifrar (placeholder `other` sem texto) também
  // não dispara: a versão decifrada chega depois com o mesmo id e passa por
  // aqui de novo.
  if (
    !incoming ||
    isGroupJid(message.chatId) ||
    (message.type === "other" && !message.text) ||
    Date.now() - messageAt.getTime() > RECENT_INBOUND_WINDOW_MS
  ) {
    return null;
  }

  if (!settings.awayEnabled || isWithinBusinessHours(settings, now))
    return null;
  const lastAwayAt = conversation.lastAwayAt
    ? new Date(conversation.lastAwayAt).getTime()
    : 0;
  if (Date.now() - lastAwayAt < AWAY_COOLDOWN_MS) return null;

  await prisma.waInboxConversation.update({
    where: { id: conversation.id },
    data: { lastAwayAt: now },
  });
  return {
    account: space,
    jid: message.chatId,
    text: settings.awayMessage,
    conversationId: conversation.id,
    reservedAt: now,
    previousAwayAt: conversation.lastAwayAt
      ? new Date(conversation.lastAwayAt)
      : null,
  };
}

/**
 * Desfaz a reserva do cooldown quando o envio da ausência falhou. Sem isto o
 * `lastAwayAt` já gravado segurava a próxima tentativa por 12h e o cliente
 * ficava sem resposta. Condicional: só volta atrás se ninguém reservou de
 * novo nesse meio-tempo (o `lastAwayAt` ainda é o desta reserva).
 */
export async function releaseAwayReply(job: WaAwayReplyJob): Promise<void> {
  await prisma.waInboxConversation.updateMany({
    where: { id: job.conversationId, lastAwayAt: job.reservedAt },
    data: { lastAwayAt: job.previousAwayAt },
  });
}

/** Quantas conversas novas criam acompanhamento ao mesmo tempo (Bug-043). */
const ENSURE_BATCH = 5;

export async function enrichChatsWithInbox(
  space: SpaceId,
  chats: WaChat[],
): Promise<WaChat[]> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const jids = chats.map((chat) => chat.id);
  const load = () =>
    prisma.waInboxConversation.findMany({
      where: { tenantId, space, chatJid: { in: jids } },
    });
  // Bug-043: antes, cada conversa passava por `ensureInboxConversation` em
  // paralelo (2 consultas por conversa a cada polling de 5 s) e o painel todo
  // ficava lento. Agora uma consulta traz o que existe e só as conversas SEM
  // acompanhamento (normalmente nenhuma) seguem o caminho de criação, em
  // lotes pequenos para não virar rajada no banco.
  let rows = await load();
  const have = new Set(rows.map((row) => row.chatJid));
  const missing = jids.filter((jid) => !have.has(jid));
  if (missing.length > 0) {
    for (let i = 0; i < missing.length; i += ENSURE_BATCH) {
      await Promise.all(
        missing
          .slice(i, i + ENSURE_BATCH)
          .map((jid) => ensureInboxConversation(space, jid)),
      );
    }
    rows = await load();
  }
  const byJid = new Map(rows.map((row) => [row.chatJid, toConversation(row)]));
  return chats.map((chat) => ({ ...chat, inbox: byJid.get(chat.id) }));
}

export interface InboxFilterInput {
  status?: WaInboxStatus;
  department?: string;
  assigneeId?: string;
  tag?: string;
}

/**
 * Jids das conversas que batem com os filtros de atendimento (status,
 * departamento, responsável, tag) — usa os índices já existentes em
 * `WaInboxConversation` (`[tenantId,space,status,department]`,
 * `[tenantId,space,assigneeId]`, GIN em `tagNames`). Devolve `null` quando
 * nenhum filtro foi passado (sinal para o chamador de "não restringir").
 */
export async function findChatJidsByInboxFilters(
  space: SpaceId,
  filters: InboxFilterInput,
): Promise<string[] | null> {
  if (
    !filters.status &&
    !filters.department &&
    !filters.assigneeId &&
    !filters.tag
  ) {
    return null;
  }
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const rows = await prisma.waInboxConversation.findMany({
    where: {
      tenantId,
      space,
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.department ? { department: filters.department } : {}),
      ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
      ...(filters.tag ? { tagNames: { has: filters.tag } } : {}),
    },
    select: { chatJid: true },
  });
  return rows.map((row) => row.chatJid);
}

export async function listInboxTags(space: SpaceId): Promise<WaInboxTag[]> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const rows = await prisma.waInboxTag.findMany({
    where: { tenantId, space },
    orderBy: { name: "asc" },
    select: { id: true, name: true, color: true },
  });
  return rows.map(toTag);
}

async function ensureTags(
  space: SpaceId,
  tenantId: string,
  tagNames: string[],
): Promise<void> {
  await Promise.all(
    tagNames.map((name) =>
      prisma.waInboxTag.upsert({
        where: { tenantId_space_name: { tenantId, space, name } },
        create: { tenantId, space, name },
        update: {},
      }),
    ),
  );
}

export async function getInboxDetails(
  space: SpaceId,
  chatJid: string,
): Promise<WaInboxDetails> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const [conversation, notes, events, tags, agents, settings] =
    await Promise.all([
      ensureInboxConversation(space, chatJid),
      prisma.waInboxNote.findMany({
        where: { tenantId, space, chatJid, deletedAt: null },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.waInboxEvent.findMany({
        where: { tenantId, space, chatJid },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      listInboxTags(space),
      listInboxAgents(space),
      getInboxSettings(space),
    ]);
  return {
    conversation,
    notes: notes.map(toNote),
    events: events.map(
      (event): WaInboxEvent => ({
        id: event.id,
        type: event.type,
        actorId: event.actorId ?? undefined,
        actorName: event.actorName ?? undefined,
        payload: event.payload ?? undefined,
        createdAt: event.createdAt.toISOString(),
      }),
    ),
    tags,
    agents,
    settings,
  };
}

export async function updateInboxConversation(
  space: SpaceId,
  chatJid: string,
  input: {
    status?: unknown;
    department?: unknown;
    assigneeId?: string | null;
    tagNames?: unknown;
  },
  actor: AuthUser,
): Promise<WaInboxConversation> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const existing = await ensureInboxConversation(space, chatJid);
  const data: Prisma.WaInboxConversationUpdateInput = {};
  const payload: Record<string, unknown> = {};

  if (input.status !== undefined) {
    const status = normalizeStatus(input.status);
    data.status = status;
    data.closedAt = status === "encerrado" ? new Date() : null;
    payload.status = { from: existing.status, to: status };
  }

  if (input.department !== undefined) {
    const department = normalizeDepartment(input.department);
    data.department = department;
    payload.department = { from: existing.department, to: department };
  }

  if (input.assigneeId !== undefined) {
    const agent = await resolveAgent(space, tenantId, input.assigneeId);
    data.assigneeId = agent?.id ?? null;
    data.assigneeName = agent?.name ?? null;
    data.assignedAt = agent ? new Date() : null;
    data.assignedById = actor.id;
    payload.assignee = {
      from: existing.assigneeId,
      to: agent?.id ?? null,
      name: agent?.name ?? null,
    };
  }

  if (input.tagNames !== undefined) {
    const tagNames = normalizeTagNames(input.tagNames);
    await ensureTags(space, tenantId, tagNames);
    data.tagNames = tagNames;
    payload.tags = tagNames;
  }

  const updated = await prisma.waInboxConversation.update({
    where: { id: existing.id },
    data,
  });

  if (Object.keys(payload).length > 0) {
    await createEvent({
      tenantId,
      space,
      chatJid,
      type:
        "department" in payload || "assignee" in payload
          ? "transferred"
          : "conversation_update",
      actor,
      payload: payload as Prisma.InputJsonValue,
    });
  }

  return toConversation(updated);
}

export async function addInboxNote(
  space: SpaceId,
  chatJid: string,
  text: string,
  actor: AuthUser,
): Promise<WaInboxNote> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const clean = text.trim();
  if (!clean) throw new BadRequestError("Nota obrigatoria.");
  if (clean.length > 2000) throw new BadRequestError("Nota muito longa.");
  await ensureInboxConversation(space, chatJid);
  const note = await prisma.waInboxNote.create({
    data: {
      tenantId,
      space,
      chatJid,
      authorId: actor.id,
      authorName: actor.name ?? actor.email ?? "Atendente",
      text: clean,
    },
  });
  await createEvent({
    tenantId,
    space,
    chatJid,
    type: "note",
    actor,
    payload: { noteId: note.id },
  });
  return toNote(note);
}

async function loadOwnNote(
  space: SpaceId,
  chatJid: string,
  noteId: string,
  actor: AuthUser,
) {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const note = await prisma.waInboxNote.findFirst({
    where: { id: noteId, tenantId, space, chatJid, deletedAt: null },
  });
  if (!note) throw new NotFoundError("Nota não encontrada.");
  if (!canModifyNote(note, actor)) {
    throw new ForbiddenError(
      "Só o autor ou um administrador pode alterar esta nota.",
    );
  }
  return note;
}

export async function updateInboxNote(
  space: SpaceId,
  chatJid: string,
  noteId: string,
  text: string,
  actor: AuthUser,
): Promise<WaInboxNote> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  const clean = text.trim();
  if (!clean) throw new BadRequestError("Nota obrigatoria.");
  if (clean.length > 2000) throw new BadRequestError("Nota muito longa.");
  await loadOwnNote(space, chatJid, noteId, actor);

  const updated = await prisma.waInboxNote.update({
    where: { id: noteId },
    data: { text: clean, editedById: actor.id, editedAt: new Date() },
  });
  await createEvent({
    tenantId,
    space,
    chatJid,
    type: "note_updated",
    actor,
    payload: { noteId },
  });
  return toNote(updated);
}

export async function softDeleteInboxNote(
  space: SpaceId,
  chatJid: string,
  noteId: string,
  actor: AuthUser,
): Promise<void> {
  const tenantId = await resolveTenantIdForChannelAccount(space);
  await loadOwnNote(space, chatJid, noteId, actor);

  await prisma.waInboxNote.update({
    where: { id: noteId },
    data: { deletedAt: new Date(), deletedById: actor.id },
  });
  await createEvent({
    tenantId,
    space,
    chatJid,
    type: "note_deleted",
    actor,
    payload: { noteId },
  });
}

function zonedParts(
  date: Date,
  timezone: string,
): { weekday: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const weekdayText = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
    weekdayText,
  );
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return { weekday: Math.max(0, weekday), minutes: hour * 60 + minute };
}

export function isWithinBusinessHours(
  settings: WaInboxSettings,
  date = new Date(),
): boolean {
  const { weekday, minutes } = zonedParts(date, settings.timezone);
  const day = settings.businessHours.find((item) => item.weekday === weekday);
  if (!day?.enabled) return false;
  const start = parseMinutes(day.start);
  const end = parseMinutes(day.end);
  // Intervalo que atravessa a meia-noite (ex.: 22:00–02:00) — a janela aberta
  // é "depois do início OU antes do fim", não "entre início e fim".
  if (end < start) return minutes >= start || minutes <= end;
  return minutes >= start && minutes <= end;
}
