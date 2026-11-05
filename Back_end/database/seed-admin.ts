/**
 * O admin inicial — conta e vínculo com o tenant, na MESMA transação.
 *
 * Antes, o seed criava só a conta: um ambiente novo nascia com um admin que não
 * pertencia a tenant nenhum, não era dono e, portanto, não alcançava
 * Configurações nem criava usuários. Aqui a conta e o vínculo nascem juntos, ou
 * nenhum dos dois.
 *
 * Regras, todas para NÃO conceder poder por suposição:
 *
 * - `owner` só quando o tenant ainda NÃO tem nenhum dono ativo (é o
 *   bootstrap). Se já tem, o admin do seed entra como `member`: rodar o seed
 *   de novo, ou em outro ambiente, nunca cria um segundo dono.
 * - Conta que JÁ existe: só a senha é trocada, como sempre foi. Nenhum vínculo
 *   é criado, promovido nem restaurado — quem já tem linha de vínculo, ativa ou
 *   revogada, fica exatamente como está; quem não tem nenhuma (legado) segue
 *   legado até o backfill, em vez de receber o tenant do seed por suposição.
 * - O tenant precisa existir e estar ativo. Nada é criado por aqui.
 *
 * Separado de `seed.ts` para poder ser testado: `seed.ts` executa `main()` ao
 * ser importado.
 */

import bcrypt from "bcryptjs";
import type { PrismaClient } from "@prisma/client";

export interface SeedAdminInput {
  email: string;
  password: string;
  /** O tenant do vínculo — o chamador o resolve, este módulo não escolhe um. */
  tenantId: string;
  name?: string;
}

export type SeedAdminResult =
  | { created: true; email: string; membership: "owner" | "member" }
  | { created: false; email: string; membership: "unchanged" };

export async function seedAdmin(
  db: PrismaClient,
  input: SeedAdminInput,
): Promise<SeedAdminResult> {
  const { email, tenantId } = input;
  // bcrypt (custo 12) é lento: fora da transação.
  const hash = await bcrypt.hash(input.password, 12);

  return db.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email } });
    if (existing) {
      await tx.user.update({
        where: { id: existing.id },
        data: { password: hash },
      });
      return { created: false, email, membership: "unchanged" } as const;
    }

    const tenant = await tx.tenant.findFirst({
      where: { id: tenantId, active: true },
      select: { id: true },
    });
    if (!tenant) {
      throw new Error(
        `O tenant "${tenantId}" não existe ou está inativo. Aplique as ` +
          `migrations (que criam o tenant padrão) antes do seed — ele não cria tenant.`,
      );
    }

    const temDono = await tx.tenantMembership.findFirst({
      where: {
        tenantId,
        active: true,
        role: "owner",
        user: { active: true },
      },
      select: { id: true },
    });
    const role = temDono ? "member" : "owner";

    const user = await tx.user.create({
      data: {
        email,
        name: input.name ?? "Ismael Correia",
        password: hash,
        role: "admin",
        emailVerifiedAt: new Date(),
      },
    });
    await tx.tenantMembership.create({
      data: { tenantId, userId: user.id, role, active: true },
    });
    return { created: true, email, membership: role } as const;
  });
}
