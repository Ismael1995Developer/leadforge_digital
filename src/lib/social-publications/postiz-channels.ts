/**
 * Leitura/escrita da escolha de conta por canal dentro de
 * `ClientIntegration.config`. Puro de propósito: só tipos do Prisma, nenhum
 * acesso a banco, sessão ou entitlement.
 *
 * Mora separado de `postiz-repository.ts` porque quem só precisa CONTAR canais
 * (métricas de capacidade do add-on) não deve arrastar a cadeia de
 * entitlement/sessão junto — isso criaria um ciclo external-addons →
 * social-publications → external-addons.
 */

import type { Prisma } from "@prisma/client";
import type { SocialPublicationChannelValue } from "./channel-mapping";

/** Conta do grupo Postiz escolhida explicitamente para um canal. */
export interface PostizChannelSelection {
  externalIntegrationId: string;
  displayName: string;
}

export type PostizChannelSelections = Partial<
  Record<SocialPublicationChannelValue, PostizChannelSelection>
>;

export const SELECTABLE_CHANNELS: readonly SocialPublicationChannelValue[] = [
  "FACEBOOK",
  "INSTAGRAM",
];

export function configObject(
  value: Prisma.JsonValue | null,
): Prisma.JsonObject {
  if (!value || Array.isArray(value) || typeof value !== "object") return {};
  return value as Prisma.JsonObject;
}

/**
 * Lê as escolhas gravadas em `config.channels`. O conteúdo é JSON livre no
 * banco, então cada campo é conferido antes de virar objeto tipado — config
 * corrompida/antiga degrada para "nada escolhido" (e o publish então exige
 * escolha explícita) em vez de virar um ID inválido.
 */
export function readChannelSelections(
  config: Prisma.JsonValue | null,
): PostizChannelSelections {
  const raw = configObject(config).channels;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const source = raw as Prisma.JsonObject;
  const selections: PostizChannelSelections = {};
  for (const channel of SELECTABLE_CHANNELS) {
    const entry = source[channel];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const id = (entry as Prisma.JsonObject).externalIntegrationId;
    const name = (entry as Prisma.JsonObject).displayName;
    if (typeof id !== "string" || !id.trim()) continue;
    selections[channel] = {
      externalIntegrationId: id,
      displayName: typeof name === "string" ? name : "",
    };
  }
  return selections;
}

/** Serializa as escolhas sem chaves `undefined` (o JSON de entrada do Prisma não aceita). */
export function selectionsToJson(
  selections: PostizChannelSelections,
): Prisma.InputJsonObject {
  return Object.fromEntries(
    SELECTABLE_CHANNELS.flatMap((channel) => {
      const selection = selections[channel];
      if (!selection) return [];
      return [
        [
          channel,
          {
            externalIntegrationId: selection.externalIntegrationId,
            displayName: selection.displayName,
          },
        ] as const,
      ];
    }),
  );
}
