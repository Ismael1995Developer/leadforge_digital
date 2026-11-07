import crypto from "crypto";

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  provisionIdempotencyKey,
  SIGNUP_PRODUCT_KEY,
} from "../saas-signup/key";
import { assertInternalActor, assertNotMaster } from "./actor";
import { HubError } from "./errors";

export const INVITE_TTL_MS = 72 * 60 * 60 * 1000;

export function hashInviteToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function newToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export async function createClientHubInvite(input: {
  actorId: string;
  organizationId: string;
  clientId: string;
  now?: Date;
}): Promise<{ inviteId: string; token: string; expiresAt: string }> {
  await assertInternalActor(input.actorId);
  const now = input.now ?? new Date();
  const [organization, client] = await Promise.all([
    prisma.saasOrganization.findUnique({
      where: { id: input.organizationId },
      select: { id: true },
    }),
    prisma.client.findFirst({
      where: { id: input.clientId, deletedAt: null },
      select: { id: true, tenantId: true, space: true },
    }),
  ]);
  if (!organization || !client) {
    throw new HubError(
      "NOT_FOUND",
      "Organização ou cliente não encontrado.",
      404,
    );
  }
  const linked = await prisma.clientHubLink.findFirst({
    where: {
      OR: [{ organizationId: organization.id }, { clientId: client.id }],
    },
    select: { id: true },
  });
  if (linked) {
    throw new HubError(
      "ALREADY_LINKED",
      "Esta organização ou este cliente já tem vínculo.",
      409,
    );
  }

  const token = newToken();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  try {
    const invite = await prisma.$transaction(async (tx) => {
      const created = await tx.clientHubInvite.create({
        data: {
          organizationId: organization.id,
          clientId: client.id,
          tenantId: client.tenantId,
          space: client.space,
          tokenHash: hashInviteToken(token),
          expiresAt,
          createdById: input.actorId,
        },
      });
      await tx.clientHubAudit.create({
        data: { inviteId: created.id, kind: "CREATED", actorId: input.actorId },
      });
      return created;
    });
    return {
      inviteId: invite.id,
      token,
      expiresAt: invite.expiresAt.toISOString(),
    };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new HubError(
        "INVITE_OPEN",
        "Já existe um convite em aberto para esta organização ou cliente.",
        409,
      );
    }
    throw error;
  }
}

export async function acceptClientHubInvite(input: {
  userId: string;
  token: string;
  now?: Date;
}): Promise<{ organizationId: string }> {
  await assertNotMaster(input.userId, "aceita o convite");
  const now = input.now ?? new Date();
  const provision = await prisma.saasProvision.findUnique({
    where: {
      idempotencyKey: provisionIdempotencyKey(input.userId, SIGNUP_PRODUCT_KEY),
    },
    select: { organizationId: true },
  });
  if (!provision) {
    throw new HubError(
      "NO_ORGANIZATION",
      "Sua conta ainda não tem organização.",
      403,
    );
  }

  const invite = await prisma.clientHubInvite.findUnique({
    where: { tokenHash: hashInviteToken(input.token) },
  });
  if (!invite) {
    throw new HubError("INVITE_NOT_FOUND", "Convite não encontrado.", 404);
  }
  if (invite.revokedAt) {
    throw new HubError("INVITE_REVOKED", "Este convite foi revogado.", 409);
  }
  if (invite.acceptedAt) {
    throw new HubError("INVITE_USED", "Este convite já foi usado.", 409);
  }
  if (invite.expiresAt.getTime() <= now.getTime()) {
    throw new HubError("INVITE_EXPIRED", "Este convite venceu.", 409);
  }
  if (invite.organizationId !== provision.organizationId) {
    throw new HubError(
      "INVITE_WRONG_ORG",
      "Este convite não é da sua organização.",
      403,
    );
  }

  try {
    await prisma.$transaction(async (tx) => {
      const linked = await tx.clientHubLink.findFirst({
        where: {
          OR: [
            { organizationId: invite.organizationId },
            { clientId: invite.clientId },
          ],
        },
        select: { id: true },
      });
      if (linked) {
        throw new HubError(
          "ALREADY_LINKED",
          "Esta organização ou este cliente já tem vínculo.",
          409,
        );
      }
      const updated = await tx.clientHubInvite.updateMany({
        where: {
          id: invite.id,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
          organizationId: provision.organizationId,
        },
        data: { acceptedAt: now, acceptedById: input.userId },
      });
      if (updated.count !== 1) {
        throw new HubError("INVITE_USED", "Este convite já foi usado.", 409);
      }
      await tx.clientHubLink.create({
        data: {
          organizationId: invite.organizationId,
          clientId: invite.clientId,
          tenantId: invite.tenantId,
          space: invite.space,
          inviteId: invite.id,
          acceptedById: input.userId,
        },
      });
      await tx.clientHubAudit.create({
        data: { inviteId: invite.id, kind: "ACCEPTED", actorId: input.userId },
      });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new HubError(
        "ALREADY_LINKED",
        "Esta organização ou este cliente já tem vínculo.",
        409,
      );
    }
    throw error;
  }
  return { organizationId: invite.organizationId };
}

export async function revokeClientHubInvite(input: {
  actorId: string;
  inviteId: string;
  now?: Date;
}): Promise<{ revoked: boolean }> {
  await assertInternalActor(input.actorId);
  const now = input.now ?? new Date();
  const invite = await prisma.clientHubInvite.findUnique({
    where: { id: input.inviteId },
    select: { id: true, revokedAt: true },
  });
  if (!invite) {
    throw new HubError("INVITE_NOT_FOUND", "Convite não encontrado.", 404);
  }
  if (invite.revokedAt) return { revoked: true };

  await prisma.$transaction(async (tx) => {
    const updated = await tx.clientHubInvite.updateMany({
      where: { id: invite.id, revokedAt: null },
      data: { revokedAt: now, revokedById: input.actorId },
    });
    if (updated.count !== 1) return;
    await tx.clientHubLink.deleteMany({ where: { inviteId: invite.id } });
    await tx.clientHubAudit.create({
      data: { inviteId: invite.id, kind: "REVOKED", actorId: input.actorId },
    });
  });
  return { revoked: true };
}
