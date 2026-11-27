/**
 * Bug-044: isenção em vigor bloqueia cobrança. A isenção é o pacote concedido
 * (`SaasPackageAssignment`, `simulated = true`, `standing = "active"`, com
 * prazo futuro ou sem prazo), gravado só pelo Master em `setExemption`; nada
 * vindo do navegador conta. Mesmo critério de `getExemptionView`.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import type { SaasProductKey } from "../saas-catalog/types";
import { SaasBillingError } from "./types";

type Db = Pick<
  PrismaClient | Prisma.TransactionClient,
  "saasPackageAssignment"
>;

export async function hasActiveExemption(
  db: Db,
  input: {
    organizationId: string;
    product: { key: SaasProductKey } | { id: string };
    now: Date;
  },
): Promise<boolean> {
  const row = await db.saasPackageAssignment.findFirst({
    where: {
      organizationId: input.organizationId,
      ...("id" in input.product
        ? { productId: input.product.id }
        : { product: { key: input.product.key } }),
      simulated: true,
      standing: "active",
      OR: [{ periodEndsAt: null }, { periodEndsAt: { gt: input.now } }],
    },
    select: { id: true },
  });
  return row !== null;
}

export async function assertNotExempt(
  db: Db,
  input: Parameters<typeof hasActiveExemption>[1],
): Promise<void> {
  if (await hasActiveExemption(db, input)) {
    throw new SaasBillingError(
      "EXEMPT",
      "a organização está isenta deste produto: não há cobrança a gerar",
    );
  }
}
