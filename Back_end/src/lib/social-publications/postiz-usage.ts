/**
 * Consumo real da assinatura Postiz da agência, medido pelo que está
 * efetivamente configurado: as contas escolhidas por canal em
 * `ClientIntegration.config.channels`.
 *
 * Só entra na conta o vínculo POSTIZ vivo (CONNECTED, opt-in ativo, sem soft
 * delete) de cliente não excluído — a mesma condição que
 * `providerModeFromMapping` usa para decidir se o cliente publica pelo
 * provider. Um cliente com vínculo desligado não ocupa canal do plano.
 *
 * Não depende da API do Postiz: a fonte é o que a agência configurou. Se algum
 * dia a API expuser o consumo real da assinatura, ela pode complementar isso
 * — mas esta métrica não pode ficar de pé sobre uma chamada externa que falha.
 */

import { prisma } from "@backend/lib/prisma";
import { readChannelSelections } from "./postiz-channels";

export interface PostizClientUsage {
  clientId: string;
  clientName: string;
  channelsUsed: number;
}

export async function getPostizChannelUsage(scope: {
  tenantId: string;
  space: string;
}): Promise<PostizClientUsage[]> {
  const mappings = await prisma.clientIntegration.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      platform: "POSTIZ",
      status: "CONNECTED",
      deletedAt: null,
      client: { deletedAt: null },
    },
    select: {
      clientId: true,
      config: true,
      client: { select: { companyName: true } },
    },
  });

  return mappings
    .filter(
      (mapping) =>
        (mapping.config as { publishingProvider?: unknown } | null)
          ?.publishingProvider === "POSTIZ",
    )
    .map((mapping) => ({
      clientId: mapping.clientId,
      clientName: mapping.client.companyName,
      channelsUsed: Object.keys(readChannelSelections(mapping.config)).length,
    }));
}
