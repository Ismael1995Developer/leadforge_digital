/**
 * Versão inicial do catálogo — Feature-023.1.
 *
 * Antes de editar preço é preciso existir produto, módulos e a v1: editar é
 * publicar a versão N+1 a partir da última (`offer-editing.ts`). Nada criava
 * essa base fora dos testes. Aqui o Master a cria uma vez, pelo painel.
 *
 * A v1 nasce SEM preço (só cotas preliminares da matriz interna); o valor entra
 * pelo fluxo normal de rascunho/publicação. Idempotente: se o produto já tem
 * versão publicada nada muda; duplo clique e corrida resolvem pelo lock e pelo
 * índice único (`P2002` = já existe).
 */

import { Prisma } from "@prisma/client";

import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { prisma } from "@backend/lib/prisma";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import { internalFlowOfferSnapshot } from "@backend/lib/saas-signup/internal-offer";

import { ERP_OFFER_DRAFT_V1 } from "./draft-catalog";
import { assertAuthorizedActor } from "./release";
import { insertModule, insertProduct, publishOfferVersion } from "./repository";
import type { SaasProductKey } from "./types";

interface InitialOffer {
  name: string;
  modules: { key: string; name: string }[];
  snapshot: () => unknown;
}

function erpSnapshot() {
  const { packages, promotion } = ERP_OFFER_DRAFT_V1;
  return {
    packages: {
      free: packages.free,
      plus: packages.plus,
      premium: packages.premium,
    },
    promotion: promotion
      ? { durationDays: promotion.durationDays, modules: promotion.modules }
      : null,
  };
}

export const INITIAL_OFFERS: Record<SaasProductKey, InitialOffer> = {
  leadforge_flow: {
    name: "LeadForge Flow",
    modules: [
      { key: "flow.crm", name: "CRM" },
      { key: "flow.projetos", name: "Projetos" },
      { key: "flow.analytics", name: "Analytics" },
      { key: "flow.whatsapp", name: "WhatsApp" },
      { key: "flow.automacao", name: "Automação" },
    ],
    snapshot: internalFlowOfferSnapshot,
  },
  erp_juridico: {
    name: "Legispro",
    modules: [
      { key: "jur.essencial", name: "Essencial" },
      { key: "jur.processos", name: "Processos" },
      { key: "jur.documentos", name: "Documentos" },
      { key: "jur.financeiro", name: "Financeiro e honorários" },
      { key: "jur.sij", name: "Publicações SIJ (tribunais)" },
    ],
    snapshot: erpSnapshot,
  },
};

/**
 * Registra em `SaasModule` os módulos do catálogo do produto que ainda faltam
 * (idempotente). A publicação recusa snapshot com módulo não registrado, e o
 * produto criado antes de um módulo novo (ex.: `jur.sij`, Feature-043) só o
 * ganha por aqui. Chamar dentro da transação de publicação.
 */
export async function ensureProductModules(
  tx: Prisma.TransactionClient,
  productId: string,
  productKey: SaasProductKey,
): Promise<void> {
  const known = new Set(
    (
      await tx.saasModule.findMany({
        where: { productId },
        select: { key: true },
      })
    ).map((mod) => mod.key),
  );
  for (const mod of INITIAL_OFFERS[productKey].modules) {
    if (!known.has(mod.key)) {
      await insertModule(tx, { productId, ...mod });
    }
  }
}

export interface InitialOfferResult {
  created: boolean;
  versionNumber: number;
}

export async function ensureInitialOffer(input: {
  productKey: SaasProductKey;
  actorId: string;
  now?: Date;
}): Promise<InitialOfferResult> {
  const spec = INITIAL_OFFERS[input.productKey];
  const now = input.now ?? new Date();
  let result: InitialOfferResult;
  try {
    result = await saasTransaction(prisma, async (tx) => {
      await assertAuthorizedActor(tx, input.actorId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-offer-initial:${input.productKey}`})::bigint)`;

      const existing = await tx.saasProduct.findUnique({
        where: { key: input.productKey },
        select: { id: true },
      });
      if (existing) {
        const latest = await tx.saasOfferVersion.findFirst({
          where: { productId: existing.id, publishedAt: { not: null } },
          orderBy: { versionNumber: "desc" },
          select: { versionNumber: true },
        });
        if (latest)
          return { created: false, versionNumber: latest.versionNumber };
      }

      const productId =
        existing?.id ??
        (await insertProduct(tx, { key: input.productKey, name: spec.name }))
          .id;
      await ensureProductModules(tx, productId, input.productKey);
      await publishOfferVersion(tx, {
        productId,
        versionNumber: 1,
        limitsApproved: true,
        snapshot: JSON.parse(JSON.stringify(spec.snapshot())),
        now,
      });
      return { created: true, versionNumber: 1 };
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return { created: false, versionNumber: 1 };
    }
    throw error;
  }

  if (result.created) {
    await logCommercialEvent({
      tenantId: AGENCY_CRM_TENANT_ID,
      space: AGENCY_CRM_SPACE,
      type: "saas.offer_initial_created",
      message: `Versão inicial da oferta ${input.productKey} criada`,
      userId: input.actorId,
      metadata: { productKey: input.productKey, versionNumber: 1 },
    });
  }
  return result;
}
