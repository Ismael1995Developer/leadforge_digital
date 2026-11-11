/**
 * Criação de conta e serialização de usuário — Feature-017.3d.
 *
 * Movido de `repository.ts` SEM mudança de comportamento (o repositório
 * reexporta `createUser`), para a equipe do cliente SaaS reusar a MESMA criação
 * de conta sem alcançar o resto do repositório da agência. `createUserInTx`
 * existe para a criação rodar dentro da transação do `withQuota`, junto da
 * contagem de assentos.
 */

import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import type { Prisma, User } from "@prisma/client";
import { BadRequestError, ConflictError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import { isUserEmailNotificationKey } from "@backend/lib/notificacoes/email-permissions";
import { isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import type { Role, UserDTO } from "./types";
import type { CreateUserInput } from "./validation";

type Tx = Prisma.TransactionClient;

export function toUserDTO(u: User): UserDTO {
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
 * Cria a conta E o vínculo dela com o tenant, na transação recebida: nunca
 * sobra um usuário sem tenant por uma falha entre as duas gravações.
 *
 * Só INSERE: e-mail já cadastrado é 409, sem tocar no usuário existente nem nos
 * vínculos dele. O papel do vínculo é sempre `member`, mesmo para
 * `role: "admin"`: `owner` não pode ser fabricado por quem cria contas. O
 * vínculo nasce ATIVO mesmo com a conta desligada (`active: false`) — quem
 * barra o login é `User.active`.
 */
export async function createUserInTx(
  tx: Tx,
  input: CreateUserInput,
  scope: { tenantId: string },
): Promise<UserDTO> {
  const email = input.email.toLowerCase();
  const exists = await tx.user.findUnique({ where: { email } });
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
  return toUserDTO(created);
}

/**
 * Cria a conta e o vínculo numa transação própria. `tenantId` é OBRIGATÓRIO
 * e sem padrão: quem chama já o obteve do contexto administrativo autenticado
 * e o provou.
 */
export async function createUser(
  input: CreateUserInput,
  scope: { tenantId: string },
): Promise<UserDTO> {
  return prisma.$transaction((tx) => createUserInTx(tx, input, scope));
}
