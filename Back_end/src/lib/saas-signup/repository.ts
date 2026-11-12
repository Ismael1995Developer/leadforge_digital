import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";

import { prisma } from "@backend/lib/prisma";

import { SIGNUP_PRODUCT_KEY } from "./key";
import { normalizeReferralCode } from "../saas-referral/code";
import { attributeSignup } from "../saas-referral/repository";
import { saasTransaction } from "../saas-billing/transaction";

const PASSWORD_COST = 12;

export type RegisterResult =
  | { outcome: "created"; userId: string }
  | { outcome: "existing"; resendUserId: string | null };

/**
 * Cria a conta pendente ou não mexe na conta que já existe.
 * Não confirma e-mail, não abre organização e não cria membership.
 */
export async function registerPublicSignup(input: {
  organizationName: string;
  email: string;
  password: string;
  ref?: string;
}): Promise<RegisterResult> {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, emailVerifiedAt: true },
  });
  if (existing) return existingResult(existing);

  const password = await bcrypt.hash(input.password, PASSWORD_COST);
  try {
    const created = await saasTransaction(prisma, async (tx) => {
      const user = await tx.user.create({
        data: {
          name: input.organizationName,
          email,
          password,
          role: "colaborador",
          kind: "HUMAN",
          spaces: [],
          whatsappSpaces: [],
          emailNotifications: [],
          active: true,
          isMasterAdmin: false,
          emailVerifiedAt: null,
        },
        select: { id: true },
      });
      await tx.saasSignupDraft.create({
        data: {
          userId: user.id,
          organizationName: input.organizationName,
          productKey: SIGNUP_PRODUCT_KEY,
        },
      });
      // Indicação (021.6): código inválido ou desconhecido é ignorado.
      await attributeSignup(tx, {
        code: normalizeReferralCode(input.ref),
        userId: user.id,
      });
      return user;
    });
    return { outcome: "created", userId: created.id };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const raced = await prisma.user.findUnique({
        where: { email },
        select: { id: true, emailVerifiedAt: true },
      });
      if (raced) return existingResult(raced);
    }
    throw error;
  }
}

function existingResult(user: {
  id: string;
  emailVerifiedAt: Date | null;
}): RegisterResult {
  return {
    outcome: "existing",
    resendUserId: user.emailVerifiedAt ? null : user.id,
  };
}
