/**
 * Emissão de notificação ao cliente SaaS (Feature-053). Único caminho de
 * escrita: outras features (onboarding, fidelidade, recuperação) chamam
 * `notifyOrganization`. Idempotente pela `dedupKey` e NUNCA lança: efeito
 * secundário não derruba a ação principal (CLAUDE.md, "Gravação crítica").
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { notifyInputSchema, type NotifyInput } from "./validation";

type Db = PrismaClient | Prisma.TransactionClient;

export type NotifyOutcome =
  | { kind: "created"; id: string }
  | { kind: "duplicate" }
  | { kind: "invalid" }
  | { kind: "failed" };

export async function notifyOrganization(
  db: Db,
  input: NotifyInput,
): Promise<NotifyOutcome> {
  const parsed = notifyInputSchema.safeParse(input);
  if (!parsed.success) return { kind: "invalid" };
  const v = parsed.data;
  try {
    const row = await db.saasClientNotification.create({
      data: {
        organizationId: v.organizationId,
        productKey: v.productKey,
        category: v.category,
        critical: v.critical,
        priority: v.priority,
        title: v.title,
        body: v.body,
        href: v.href ?? null,
        ...(v.startsAt ? { startsAt: v.startsAt } : {}),
        expiresAt: v.expiresAt ?? null,
        source: v.source,
        dedupKey: v.dedupKey,
      },
      select: { id: true },
    });
    return { kind: "created", id: row.id };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return { kind: "duplicate" };
    }
    return { kind: "failed" };
  }
}
