/**
 * Repositório de Usuários e Jornada (WorkSchedule).
 * CRUD de equipe com hash de senha (bcrypt) e horário de trabalho por usuário.
 */

import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import type { User, WorkSchedule } from "@prisma/client";
import { NotFoundError, ConflictError } from "@/lib/api";
import { isSpaceId, type SpaceId } from "@/lib/spaces/config";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { defaultSchedule, sanitizeBreaks, DEFAULT_TIMEZONE } from "./schedule";
import type { UserDTO, WorkScheduleDTO, Role, WorkBreak } from "./types";
import type {
  CreateUserInput,
  UpdateUserInput,
  ScheduleInput,
} from "./validation";

function toUserDTO(u: User): UserDTO {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: (u.role === "admin" ? "admin" : "colaborador") as Role,
    spaces: (u.spaces ?? []).filter(isSpaceId) as SpaceId[],
    whatsappSpaces: (u.whatsappSpaces ?? []).filter(isSpaceId) as SpaceId[],
    active: u.active,
    twoFactorEnabled: u.twoFactorEnabled,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
  };
}

export async function listUsers(): Promise<UserDTO[]> {
  const rows = await prisma.user.findMany({ orderBy: { createdAt: "asc" } });
  return rows.map(toUserDTO);
}

/**
 * Lista enxuta (id + nome) dos usuários ativos que têm acesso ao espaço
 * ativo — para vincular responsável a uma tarefa. Admin (spaces vazio por
 * design) sempre aparece, já que ele acessa qualquer espaço.
 */
export async function listTeam(): Promise<{ id: string; name: string }[]> {
  const space = await getActiveSpaceId();
  return prisma.user.findMany({
    where: {
      active: true,
      OR: [{ role: "admin" }, { spaces: { has: space } }],
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

export async function getUser(id: string): Promise<UserDTO | null> {
  const u = await prisma.user.findUnique({ where: { id } });
  return u ? toUserDTO(u) : null;
}

export async function createUser(input: CreateUserInput): Promise<UserDTO> {
  const email = input.email.toLowerCase();
  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) throw new ConflictError("Já existe um usuário com este e-mail.");

  const password = await bcrypt.hash(input.password, 10);
  const spaces = input.role === "admin" ? [] : input.spaces;
  const u = await prisma.user.create({
    data: {
      name: input.name,
      email,
      password,
      role: input.role,
      spaces,
      // whatsappSpaces é sempre um subconjunto de spaces — nunca libera o
      // WhatsApp de um espaço ao qual o colaborador não tem acesso geral.
      whatsappSpaces:
        input.role === "admin"
          ? []
          : input.whatsappSpaces.filter((s) => spaces.includes(s)),
      active: input.active,
    },
  });
  return toUserDTO(u);
}

export async function updateUser(
  id: string,
  input: UpdateUserInput,
): Promise<UserDTO> {
  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError("Usuário não encontrado");

  if (input.email) {
    const email = input.email.toLowerCase();
    const clash = await prisma.user.findFirst({
      where: { email, NOT: { id } },
      select: { id: true },
    });
    if (clash) throw new ConflictError("Já existe um usuário com este e-mail.");
  }

  const role = input.role ?? (existing.role as Role);
  const data: Parameters<typeof prisma.user.update>[0]["data"] = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.email !== undefined) data.email = input.email.toLowerCase();
  if (input.role !== undefined) data.role = input.role;
  if (input.active !== undefined) data.active = input.active;

  const finalSpaces = role === "admin" ? [] : (input.spaces ?? existing.spaces);
  if (input.spaces !== undefined || input.role !== undefined) {
    // Admin não carrega lista de espaços (vê todos).
    data.spaces = finalSpaces;
  }
  if (
    input.whatsappSpaces !== undefined ||
    input.spaces !== undefined ||
    input.role !== undefined
  ) {
    // whatsappSpaces é sempre um subconjunto do spaces final (pós-update) —
    // nunca libera o WhatsApp de um espaço ao qual o colaborador não acessa.
    const finalWhatsapp =
      role === "admin" ? [] : (input.whatsappSpaces ?? existing.whatsappSpaces);
    data.whatsappSpaces = finalWhatsapp.filter((s) => finalSpaces.includes(s));
  }
  if (input.password) data.password = await bcrypt.hash(input.password, 10);

  const u = await prisma.user.update({ where: { id }, data });
  return toUserDTO(u);
}

export async function deleteUser(id: string): Promise<void> {
  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError("Usuário não encontrado");
  await prisma.user.delete({ where: { id } });
}

/** Nº de admins ativos (para impedir remover/rebaixar o último). */
export async function countActiveAdmins(exceptId?: string): Promise<number> {
  return prisma.user.count({
    where: {
      role: "admin",
      active: true,
      NOT: exceptId ? { id: exceptId } : undefined,
    },
  });
}

// ---------------------------------------------------------------------------
// Jornada / horário de trabalho
// ---------------------------------------------------------------------------

function toScheduleDTO(s: WorkSchedule): WorkScheduleDTO {
  return {
    userId: s.userId,
    // `space` só é null em linha órfã de migração (Fase 8.4) — esta função
    // só recebe linhas achadas por userId+space (chave composta), que por
    // construção nunca é uma linha órfã (o parâmetro `space` do caller é
    // sempre um SpaceId concreto).
    space: s.space as SpaceId,
    timezone: s.timezone,
    workDays: s.workDays,
    workStart: s.workStart,
    workEnd: s.workEnd,
    breaks: Array.isArray(s.breaks) ? (s.breaks as unknown as WorkBreak[]) : [],
    autoPause: s.autoPause,
    autoCloseAtEnd: s.autoCloseAtEnd,
    weeklyTargetMinutes: s.weeklyTargetMinutes,
  };
}

/**
 * Horário do usuário NO ESPAÇO informado (Fase 8.4 — uma jornada por
 * userId+space) — devolve o default do espaço (não persistido) se o usuário
 * não configurou nada ali ainda. NUNCA herda a jornada de outro espaço, nem
 * silenciosa nem explicitamente.
 */
export async function getSchedule(
  userId: string,
  space: SpaceId,
): Promise<WorkScheduleDTO> {
  const s = await prisma.workSchedule.findUnique({
    where: { userId_space: { userId, space } },
  });
  return s ? toScheduleDTO(s) : defaultSchedule(userId, space);
}

/**
 * Mesma resolução de `getSchedule`, em lote — 1 `findMany` para várias
 * pessoas em vez de N `findUnique` (perf da Jornada de Trabalho: antes,
 * `getJornada` chamava `getSchedule` uma vez por colaborador distinto do
 * período). Quem não tem WorkSchedule NESTE espaço cai no mesmo default —
 * nunca herda a jornada de outro espaço, igual à versão singular.
 */
export async function getSchedules(
  userIds: string[],
  space: SpaceId,
): Promise<Map<string, WorkScheduleDTO>> {
  const result = new Map<string, WorkScheduleDTO>();
  if (userIds.length === 0) return result;

  const rows = await prisma.workSchedule.findMany({
    where: { userId: { in: userIds }, space },
  });
  for (const row of rows) result.set(row.userId, toScheduleDTO(row));
  for (const id of userIds) {
    if (!result.has(id)) result.set(id, defaultSchedule(id, space));
  }
  return result;
}

export async function upsertSchedule(
  userId: string,
  space: SpaceId,
  input: ScheduleInput,
): Promise<WorkScheduleDTO> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });
  if (!user) throw new NotFoundError("Usuário não encontrado");

  const existing = await prisma.workSchedule.findUnique({
    where: { userId_space: { userId, space } },
    select: { timezone: true },
  });

  const breaks = sanitizeBreaks(input.breaks) as unknown as object;
  const data = {
    workDays: input.workDays,
    workStart: input.workStart,
    workEnd: input.workEnd,
    breaks,
    // Sem UI de fuso ainda: preserva o já salvo (ou o default do espaço numa
    // jornada nova) em vez de resetar a cada save de outro campo.
    timezone: input.timezone ?? existing?.timezone ?? DEFAULT_TIMEZONE,
    autoPause: input.autoPause,
    autoCloseAtEnd: input.autoCloseAtEnd,
    weeklyTargetMinutes: input.weeklyTargetMinutes,
  };
  const s = await prisma.workSchedule.upsert({
    where: { userId_space: { userId, space } },
    create: { userId, space, ...data },
    update: data,
  });
  return toScheduleDTO(s);
}
