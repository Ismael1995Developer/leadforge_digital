/**
 * Origem VIVA de um `ClientFeatureEntitlement` (PR 4E.7) — módulo-folha (só
 * tipos do Prisma, sem sessão nem `spaces/server`) para poder ser importado
 * por consumidores que rodam fora de contexto de painel e por testes que
 * mockam só o Prisma.
 *
 * Contrato: contrato assinado e não excluído OU compra self-service (sem
 * contrato, origem SITE_PACKAGE). Todo consumidor que exigia "contrato
 * assinado" segue idêntico para o que existia e passa a enxergar a compra
 * pelo site — sem relaxar nada para uma linha sem contrato de outra origem.
 */

import type { Prisma } from "@prisma/client";

export const SIGNED_CONTRACT_OR_SITE_PACKAGE = {
  OR: [
    { contract: { status: "SIGNED", deletedAt: null } },
    { contractId: null, sourceType: "SITE_PACKAGE" },
  ],
} satisfies Prisma.ClientFeatureEntitlementWhereInput;

/** Variante da apuração Bolten (4D.2): contrato não excluído, qualquer status. */
export const LIVE_CONTRACT_OR_SITE_PACKAGE = {
  OR: [
    { contract: { deletedAt: null } },
    { contractId: null, sourceType: "SITE_PACKAGE" },
  ],
} satisfies Prisma.ClientFeatureEntitlementWhereInput;
