/**
 * Ticket de uso único do checkout do LegisPro (Feature-036, decisão do dono:
 * login automático ao confirmar o código).
 *
 * Quem confirma o código do e-mail NO MESMO NAVEGADOR do cadastro (cookie
 * assinado `lf_pending_verify`, Feature-033.C1) ganha um ticket que vira sessão
 * uma vez, nos próximos 5 minutos, pelo provider `checkout-ticket` do NextAuth.
 * Outro aparelho ou cookie vencido seguem pelo login normal.
 *
 * Segurança:
 * - 32 bytes aleatórios; só o sha256 vai para o banco, nunca o token.
 * - Uso único por `updateMany` condicional (`usedAt` nulo e dentro do prazo):
 *   duas requisições concorrentes não consomem o mesmo ticket.
 * - O ticket viaja num cookie httpOnly (nunca no corpo da resposta nem em log).
 * - Quem consome confere de novo a conta: ativa, humana, e-mail confirmado e
 *   SEM 2FA ligado (conta com 2FA entra pelo login normal, com o código).
 */

import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

export const CHECKOUT_TICKET_COOKIE = "lf_checkout_ticket";
export const CHECKOUT_TICKET_TTL_MS = 5 * 60 * 1000;

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** Emite o ticket e devolve o token cru (só para o cookie). */
export async function issueCheckoutLoginTicket(
  db: Pick<PrismaClient, "checkoutLoginTicket">,
  userId: string,
  now: Date = new Date(),
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.checkoutLoginTicket.create({
    data: {
      userId,
      tokenHash: hash(token),
      expiresAt: new Date(now.getTime() + CHECKOUT_TICKET_TTL_MS),
    },
  });
  return token;
}

/**
 * Consome o ticket. Devolve o `userId` só na primeira vez, dentro do prazo;
 * qualquer outra coisa (vencido, já usado, forjado, vazio) devolve `null`.
 */
export async function consumeCheckoutLoginTicket(
  db: Pick<PrismaClient, "checkoutLoginTicket">,
  token: string | null | undefined,
  now: Date = new Date(),
): Promise<string | null> {
  if (!token || token.length < 32 || token.length > 100) return null;
  const tokenHash = hash(token);
  const used = await db.checkoutLoginTicket.updateMany({
    where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (used.count !== 1) return null;
  const row = await db.checkoutLoginTicket.findUnique({
    where: { tokenHash },
    select: { userId: true },
  });
  return row?.userId ?? null;
}

/** A conta pode entrar pelo ticket? (a de 2FA usa o login normal). */
export function canEnterWithCheckoutTicket(user: {
  active: boolean;
  kind: string;
  emailVerifiedAt: Date | null;
  twoFactorEnabled: boolean;
  isMasterAdmin: boolean;
}): boolean {
  return (
    user.active &&
    user.kind === "HUMAN" &&
    user.emailVerifiedAt !== null &&
    !user.twoFactorEnabled &&
    !user.isMasterAdmin
  );
}
