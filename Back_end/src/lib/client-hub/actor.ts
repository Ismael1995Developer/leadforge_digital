import { prisma } from "@backend/lib/prisma";
import { HubError } from "./errors";

export async function assertInternalActor(actorId: string): Promise<void> {
  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: { role: true, active: true, kind: true },
  });
  if (!actor?.active || actor.role !== "admin" || actor.kind !== "HUMAN") {
    throw new HubError(
      "NOT_INTERNAL",
      "Só um perfil interno cria ou revoga convite.",
      403,
    );
  }
}

/** O Master não vira o cliente. A leitura de suporte continua pendente na D24. */
export async function assertNotMaster(
  userId: string,
  action: string,
): Promise<void> {
  const actor = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, active: true, isMasterAdmin: true },
  });
  if (actor?.active && actor.role === "admin" && actor.isMasterAdmin) {
    throw new HubError(
      "MASTER_BLOCKED",
      `O Master não ${action} em nome do cliente.`,
      403,
    );
  }
}
