/**
 * Repositório de Usuários e Jornada (WorkSchedule).
 * CRUD de equipe com hash de senha (bcrypt) e horário de trabalho por usuário.
 */

import { randomBytes } from "crypto";
import { prisma } from "@backend/lib/prisma";
import bcrypt from "bcryptjs";
import type { Prisma, User, WorkSchedule } from "@prisma/client";
import {
  BadRequestError,
  NotFoundError,
  ConflictError,
  ForbiddenError,
} from "@backend/lib/api";
import { isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import { isUserEmailNotificationKey } from "@backend/lib/notificacoes/email-permissions";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { defaultSchedule, sanitizeBreaks, DEFAULT_TIMEZONE } from "./schedule";
import {
  assertCanManage,
  loadTenantMember,
  type UserScope,
} from "./tenant-scope";
import type {
  UserDTO,
  UserKind,
  WorkScheduleDTO,
  Role,
  WorkBreak,
} from "./types";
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
    kind: u.kind,
    role: (u.role === "admin" ? "admin" : "colaborador") as Role,
    spaces: (u.spaces ?? []).filter(isSpaceId) as SpaceId[],
    whatsappSpaces: (u.whatsappSpaces ?? []).filter(isSpaceId) as SpaceId[],
    emailNotifications:
      u.kind === "AI"
        ? []
        : (u.emailNotifications ?? []).filter(isUserEmailNotificationKey),
    active: u.active,
    twoFactorEnabled: u.twoFactorEnabled,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
  };
}

/**
 * Os membros ATIVOS do tenant do ator. Quem nunca teve vínculo (legado) aparece
 * SÓ no tenant padrão da instalação — onde sempre operou —, para não sumir do
 * painel; em qualquer outro tenant seria atribuí-lo por suposição e mostrar a
 * mesma conta a todos os donos. Aparecer não dá poder sobre ele: as operações
 * sensíveis seguem negadas (ver `tenant-scope.ts`).
 */
export async function listUsers(
  scope: Pick<UserScope, "tenantId">,
): Promise<UserDTO[]> {
  const doTenant = {
    tenantMemberships: { some: { tenantId: scope.tenantId, active: true } },
  };
  const legado = { tenantMemberships: { none: {} } };
  const rows = await prisma.user.findMany({
    where: {
      OR:
        scope.tenantId === getDefaultTenantId()
          ? [doTenant, legado]
          : [doTenant],
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(toUserDTO);
}

/**
 * Lista enxuta (id + nome) dos usuários ativos que têm acesso ao espaço
 * ativo — para vincular responsável a uma tarefa. Admin (spaces vazio por
 * design) sempre aparece, já que ele acessa qualquer espaço.
 */
export async function listTeam(): Promise<
  { id: string; name: string; kind: UserKind }[]
> {
  const space = await getActiveSpaceId();
  return prisma.user.findMany({
    where: {
      active: true,
      OR: [{ role: "admin" }, { spaces: { has: space } }],
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, kind: true },
  });
}

/**
 * Cria a conta E o vínculo dela com o tenant, na MESMA transação: nunca sobra
 * um usuário sem tenant (invisível às provas de vínculo) por uma falha entre
 * as duas gravações.
 *
 * `tenantId` é OBRIGATÓRIO e não tem padrão: quem chama já o obteve do contexto
 * administrativo autenticado e o provou (`requireTenantAdmin` +
 * `assertTenantMembership`). Aqui a existência do tenant fica por conta da FK
 * de `TenantMembership` — tenant inexistente derruba a transação inteira, e o
 * usuário recém-inserido some junto.
 *
 * Só INSERE: e-mail já cadastrado é 409, sem tocar no usuário existente nem nos
 * vínculos dele. Por isso um vínculo revogado nunca é restaurado por aqui.
 *
 * O papel do vínculo é sempre `member`, mesmo para `role: "admin"`: `owner` dá
 * acesso a Configurações e não pode ser fabricado por quem cria contas. O
 * vínculo nasce ATIVO mesmo com a conta desligada (`active: false`) — quem
 * barra o login é `User.active`; um vínculo inativo significa "revogado", e
 * reativar a conta depois não pode deixá-la sem tenant.
 */
export async function createUser(
  input: CreateUserInput,
  scope: { tenantId: string },
): Promise<UserDTO> {
  const email = input.email.toLowerCase();
  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) throw new ConflictError("Já existe um usuário com este e-mail.");

  // IA não tem senha (o acesso dela é por chave de API): grava o hash de um
  // segredo aleatório descartado na hora — nenhuma senha digitada casa com
  // ele. O login ainda recusa `kind = AI` antes de comparar (Front_End/src/auth.ts).
  const secret =
    input.kind === "AI" ? randomBytes(32).toString("hex") : input.password;
  if (!secret)
    throw new BadRequestError("A senha deve ter ao menos 8 caracteres");
  const password = await bcrypt.hash(secret, 10);
  const spaces = input.role === "admin" ? [] : input.spaces;
  const u = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        name: input.name,
        email,
        password,
        kind: input.kind,
        role: input.role,
        spaces,
        // whatsappSpaces é sempre um subconjunto de spaces — nunca libera o
        // WhatsApp de um espaço ao qual o colaborador não tem acesso geral.
        whatsappSpaces:
          input.role === "admin"
            ? []
            : input.whatsappSpaces.filter((s) => spaces.includes(s)),
        // IA nunca recebe notificação: a lista nasce vazia mesmo que a
        // validação da borda seja contornada.
        emailNotifications:
          input.kind === "AI" ? [] : [...new Set(input.emailNotifications)],
        active: input.active,
        // Conta aberta por um administrador já nasce confirmada. O banco não
        // tem default: o cadastro público futuro grava null até o link.
        emailVerifiedAt: new Date(),
      },
    });
    await tx.tenantMembership.create({
      data: {
        tenantId: scope.tenantId,
        userId: created.id,
        role: "member",
        active: true,
      },
    });
    return created;
  });
  return toUserDTO(u);
}

type Tx = Prisma.TransactionClient;

/**
 * Serializa as operações que podem tirar um administrador do tenant. Sem o
 * lock, dois pedidos simultâneos — apagar X e apagar Y, os dois últimos admins —
 * contariam "ainda sobra o outro" e passariam, deixando o tenant sem nenhum.
 */
async function lockTenantAdmins(tx: Tx, tenantId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`user-admins:${tenantId}`})::bigint)`;
}

/**
 * Impede remover/rebaixar/desligar o último administrador ATIVO DO TENANT.
 * Conta só quem é membro ativo dele: um admin de outro tenant não sustenta
 * este — e, ao contrário da contagem global de antes, o tenant não fica sem
 * ninguém por causa de quem existe em outro.
 */
async function assertNotLastAdmin(
  tx: Tx,
  tenantId: string,
  targetId: string,
): Promise<void> {
  const outros = await tx.user.count({
    where: {
      role: "admin",
      active: true,
      NOT: { id: targetId },
      tenantMemberships: { some: { tenantId, active: true } },
    },
  });
  if (outros === 0) {
    throw new ForbiddenError(
      "É necessário manter ao menos um administrador ativo.",
    );
  }
}

/**
 * Edita uma conta. O ator PRECISA ser dono (ou Master) do tenant de `scope`, e
 * o alvo PRECISA ser membro ativo dele — e, para quem não é Master, pertencer
 * só a ele e não ser Master (ver `tenant-scope.ts`). As provas rodam DENTRO da
 * transação da escrita, sob o lock do tenant: uma rota não consegue esquecê-las
 * nem ser ultrapassada por um pedido concorrente.
 *
 * Alvo fora do tenant, legado ou de vínculo revogado: 404 e NADA é alterado.
 */
export async function updateUser(
  id: string,
  input: UpdateUserInput,
  scope: UserScope,
): Promise<UserDTO> {
  // bcrypt é lento e não precisa segurar o lock do tenant.
  const passwordHash = input.password
    ? await bcrypt.hash(input.password, 10)
    : undefined;

  const u = await prisma.$transaction(async (tx) => {
    await lockTenantAdmins(tx, scope.tenantId);
    const target = await loadTenantMember(scope, id, tx);
    assertCanManage(scope, target);
    const existing = target.user;

    if (existing.kind === "AI") {
      if (passwordHash) {
        throw new BadRequestError(
          "Usuário de IA não tem senha: o acesso dele é por chave de API.",
        );
      }
      if (input.role === "admin") {
        throw new BadRequestError("Usuário de IA não pode ser administrador.");
      }
      if (input.emailNotifications && input.emailNotifications.length > 0) {
        throw new BadRequestError(
          "Usuário de IA não recebe notificação por e-mail.",
        );
      }
    }

    if (input.email) {
      const email = input.email.toLowerCase();
      const clash = await tx.user.findFirst({
        where: { email, NOT: { id } },
        select: { id: true },
      });
      if (clash)
        throw new ConflictError("Já existe um usuário com este e-mail.");
    }

    // Não permitir rebaixar/desativar o último admin ativo do tenant.
    const losingAdmin =
      existing.role === "admin" &&
      ((input.role && input.role !== "admin") || input.active === false);
    if (losingAdmin) await assertNotLastAdmin(tx, scope.tenantId, id);

    const role = input.role ?? (existing.role as Role);
    const data: Prisma.UserUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.email !== undefined) data.email = input.email.toLowerCase();
    if (input.role !== undefined) data.role = input.role;
    if (input.active !== undefined) data.active = input.active;

    const finalSpaces =
      role === "admin" ? [] : (input.spaces ?? existing.spaces);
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
        role === "admin"
          ? []
          : (input.whatsappSpaces ?? existing.whatsappSpaces);
      data.whatsappSpaces = finalWhatsapp.filter((s) =>
        finalSpaces.includes(s),
      );
    }
    if (input.emailNotifications !== undefined) {
      data.emailNotifications = [...new Set(input.emailNotifications)];
    }
    if (passwordHash) data.password = passwordHash;
    // Senha ou e-mail trocados: toda sessão aberta antes disto deixa de valer
    // (o JWT é a sessão; sem mover o marco, quem tinha o cookie seguia dentro).
    // Papel e espaços NÃO derrubam: o `jwt` os relê do banco na janela de
    // conferência (`auth/session-claims.ts`).
    if (passwordHash || input.email !== undefined) {
      data.sessionsValidFrom = new Date();
    }

    return tx.user.update({ where: { id }, data });
  });
  return toUserDTO(u);
}

/** Remove uma conta — mesmas provas de `updateUser`, mesma transação. */
export async function deleteUser(id: string, scope: UserScope): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockTenantAdmins(tx, scope.tenantId);
    const target = await loadTenantMember(scope, id, tx);
    assertCanManage(scope, target);
    if (target.user.role === "admin") {
      await assertNotLastAdmin(tx, scope.tenantId, id);
    }
    await tx.user.delete({ where: { id } });
  });
}

/**
 * Desliga o 2FA de OUTRA conta (perdeu o autenticador) — sem senha, então a
 * prova de tenant é o que impede o dono de B de desarmar a conta de A antes de
 * trocar a senha dela.
 */
export async function resetUserTwoFactor(
  id: string,
  scope: UserScope,
): Promise<{ email: string }> {
  return prisma.$transaction(async (tx) => {
    const target = await loadTenantMember(scope, id, tx);
    assertCanManage(scope, target);
    if (target.user.isMasterAdmin) {
      throw new ForbiddenError(
        "A recuperação desta conta não está disponível nesta rota.",
      );
    }
    await tx.user.update({
      where: { id },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorBackupCodes: [],
      },
    });
    return { email: target.user.email };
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
