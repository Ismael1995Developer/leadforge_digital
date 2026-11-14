import type { Prisma } from "@prisma/client";

import { SignupFlowError } from "./errors";
import type { SaasProductKey } from "@backend/lib/saas-catalog/types";
import { SIGNUP_PRODUCT_KEY } from "./key";

type Tx = Prisma.TransactionClient;

/** Papel do titular DENTRO do tenant da organização. Não é papel global. */
export const ORGANIZATION_OWNER_ROLE = "owner";

/** Tipo do evento na trilha da concessão (`SaasGrantEvent.kind`). */
export const ORGANIZATION_TENANT_EVENT = "organization_tenant_provisioned";

/**
 * Slug do tenant da organização. Derivado do id da organização (cuid gerado
 * pelo banco), nunca do nome digitado: determinístico, único e sem texto do
 * cliente.
 */
export function organizationTenantSlug(organizationId: string): string {
  return `org-${organizationId}`;
}

/**
 * Feature-017.2 (D33): garante UM `Tenant` operacional para a organização e o
 * vínculo `owner` do titular. Roda dentro da transação da provisão
 * (`concludeInTransaction`), que já travou o `User` com `FOR UPDATE`.
 *
 * - Idempotente: organização que já tem tenant só reaproveita; o vínculo do
 *   titular é criado se faltar e nunca reativado se foi revogado.
 * - Concorrência: a linha da organização é travada com `FOR UPDATE`; duas
 *   chamadas simultâneas serializam e a segunda enxerga o tenant da primeira.
 *   O `@unique` de `SaasOrganization.tenantId` e o de `Tenant.slug` ficam de
 *   rede de segurança no banco.
 * - Nada do cliente entra: o tenant é o da organização lida aqui, o espaço é
 *   a constante `SAAS_SPACE` (só partição, não há linha de espaço a criar).
 * - Sem privilégio: não toca `User.role`, `isMasterAdmin` nem `spaces`.
 *   Conta que não é humana, ou que tem papel global elevado ou outro vínculo
 *   vivo, não ganha organização (a transação inteira é desfeita).
 * - IA e scraping nascem desligados (`aiEnabled`/`prospectScrapeEnabled`
 *   `false`; o padrão do schema é `true` para scraping).
 * - Não aciona n8n, Meta, IA, WhatsApp nem e-mail.
 */
export async function ensureOrganizationTenant(
  tx: Tx,
  input: {
    organizationId: string;
    userId: string;
    /** Produto do cadastro (Feature-032.3); ausente = Flow. */
    productKey?: SaasProductKey;
  },
): Promise<{ tenantId: string; created: boolean }> {
  await tx.$queryRaw`SELECT id FROM "SaasOrganization" WHERE id = ${input.organizationId} FOR UPDATE`;
  const organization = await tx.saasOrganization.findUnique({
    where: { id: input.organizationId },
    select: { id: true, name: true, tenantId: true },
  });
  if (!organization) {
    throw new SignupFlowError(404, "Cadastro não encontrado.");
  }

  let tenantId = organization.tenantId;
  let created = false;
  if (!tenantId) {
    await assertCanOwnOrganization(tx, input.userId);
    const tenant = await tx.tenant.create({
      data: {
        slug: organizationTenantSlug(organization.id),
        name: organization.name,
        active: true,
        aiEnabled: false,
        aiAutoReplyEnabled: false,
        prospectScrapeEnabled: false,
      },
      select: { id: true },
    });
    await tx.saasOrganization.update({
      where: { id: organization.id },
      data: { tenantId: tenant.id },
    });
    tenantId = tenant.id;
    created = true;
  }

  // Sem `update`: vínculo revogado continua revogado.
  await tx.tenantMembership.upsert({
    where: { tenantId_userId: { tenantId, userId: input.userId } },
    create: {
      tenantId,
      userId: input.userId,
      role: ORGANIZATION_OWNER_ROLE,
      active: true,
    },
    update: {},
  });

  if (created) {
    const product = await tx.saasProduct.findUnique({
      where: { key: input.productKey ?? SIGNUP_PRODUCT_KEY },
      select: { id: true },
    });
    if (product) {
      await tx.saasGrantEvent.create({
        data: {
          organizationId: organization.id,
          productId: product.id,
          kind: ORGANIZATION_TENANT_EVENT,
          payload: { tenantId },
        },
      });
    }
  }
  return { tenantId, created };
}

async function assertCanOwnOrganization(tx: Tx, userId: string) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      active: true,
      kind: true,
      role: true,
      isMasterAdmin: true,
      tenantMemberships: {
        where: { active: true },
        select: { id: true },
        take: 1,
      },
    },
  });
  if (
    !user ||
    !user.active ||
    user.kind !== "HUMAN" ||
    user.role !== "colaborador" ||
    user.isMasterAdmin ||
    user.tenantMemberships.length > 0
  ) {
    throw new SignupFlowError(
      403,
      "Esta conta não pode receber uma organização própria.",
    );
  }
}
