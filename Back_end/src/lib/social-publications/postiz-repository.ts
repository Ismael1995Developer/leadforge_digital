import type { ClientIntegration, Prisma } from "@prisma/client";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { hasActiveFeatureEntitlement } from "@backend/lib/external-addons/entitlements";
import { logWarn } from "@backend/lib/observability/logger";
import type { SocialPublicationChannelValue } from "./channel-mapping";
import {
  configObject,
  readChannelSelections,
  selectionsToJson,
  type PostizChannelSelection,
  type PostizChannelSelections,
} from "./postiz-channels";
import type {
  SocialPublishingChannel,
  SocialPublishingProviderKind,
} from "./provider";
import {
  PostizProvider,
  PostizProviderError,
  type PostizGroup,
} from "./postiz-provider";

export const SOCIAL_PUBLISHING_FEATURE_KEY = "social.publishing";

export type { PostizChannelSelection, PostizChannelSelections };
export { readChannelSelections };

export interface PostizClientScope {
  tenantId: string;
  space: string;
  clientId: string;
}

/** Só a listagem de canais — o que basta para escolher/validar uma conta. */
interface PostizChannelLister {
  listChannels(groupId: string): Promise<SocialPublishingChannel[]>;
}

interface PostizManagementProvider extends PostizChannelLister {
  listGroups(): Promise<PostizGroup[]>;
}

export interface PostizClientChannelsDTO {
  provider: SocialPublishingProviderKind;
  configured: boolean;
  enabled: boolean;
  groupName: string | null;
  /** INACTIVE = cliente não contratou publicação social (ver rota GET). */
  entitlement: "ACTIVE" | "INACTIVE";
  /** A LeadForge tem credencial Postiz no servidor? Independe do cliente. */
  globalConfigured: boolean;
  available: boolean;
  channels: SocialPublishingChannel[];
  /** Escolha já persistida por canal — ausente significa "ainda não escolhido". */
  selections: PostizChannelSelections;
  error?: { status: PostizProviderError["code"]; message: string };
}

export function providerModeFromMapping(
  mapping: Pick<ClientIntegration, "status" | "externalId" | "config"> | null,
): SocialPublishingProviderKind {
  if (!mapping?.externalId || mapping.status !== "CONNECTED") return "LEGACY";
  return configObject(mapping.config).publishingProvider === "POSTIZ"
    ? "POSTIZ"
    : "LEGACY";
}

async function assertClientInScope(scope: PostizClientScope): Promise<void> {
  const client = await prisma.client.findFirst({
    where: {
      id: scope.clientId,
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!client) throw new NotFoundError("Cliente não encontrado.");
}

async function findMapping(scope: PostizClientScope) {
  return prisma.clientIntegration.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      platform: "POSTIZ",
      deletedAt: null,
    },
  });
}

async function assertEntitlement(scope: PostizClientScope): Promise<void> {
  const active = await hasActiveFeatureEntitlement(
    scope.clientId,
    SOCIAL_PUBLISHING_FEATURE_KEY,
    scope.space,
    scope.tenantId,
  );
  if (!active) {
    throw new ForbiddenError(
      "O cliente não possui o recurso de publicação social ativo.",
    );
  }
}

/**
 * Rollout explícito. Cliente sem mapeamento POSTIZ continua no executor legado;
 * opt-in POSTIZ sem entitlement é negado, nunca cai silenciosamente no legado.
 */
export async function resolveSocialPublishingProvider(
  scope: PostizClientScope,
): Promise<SocialPublishingProviderKind> {
  await assertClientInScope(scope);
  const mapping = await findMapping(scope);
  const mode = providerModeFromMapping(mapping);
  if (mode === "POSTIZ") await assertEntitlement(scope);
  return mode;
}

export async function configurePostizClientMapping(
  scope: PostizClientScope,
  input: { groupId: string; enabled: boolean },
  provider: PostizManagementProvider = new PostizProvider(),
): Promise<{
  configured: true;
  enabled: boolean;
  groupName: string;
  status: "CONNECTED" | "DISABLED";
}> {
  await assertClientInScope(scope);
  // Entitlement ANTES de qualquer chamada ao Postiz: nenhuma requisição sai
  // para a conta global por causa de um cliente que não paga o recurso.
  await assertEntitlement(scope);
  const groupId = input.groupId.trim();
  if (!groupId) throw new BadRequestError("Selecione um grupo Postiz.");

  let groups: PostizGroup[];
  try {
    groups = await provider.listGroups();
  } catch (error) {
    if (error instanceof PostizProviderError) {
      await logWarn({
        scope: "social-publications.postiz",
        action: "list-groups-failed",
        message: error.message,
        statusCode: error.httpStatus,
        tenantId: scope.tenantId,
        space: scope.space,
        metadata: { clientId: scope.clientId, providerStatus: error.code },
      });
    }
    throw error;
  }
  const group = groups.find((candidate) => candidate.id === groupId);
  if (!group) {
    throw new BadRequestError("O grupo informado não pertence à conta Postiz.");
  }

  const alreadyAssigned = await prisma.clientIntegration.findFirst({
    where: {
      platform: "POSTIZ",
      externalId: group.id,
      deletedAt: null,
      NOT: { clientId: scope.clientId },
    },
    select: { id: true },
  });
  if (alreadyAssigned) {
    throw new ConflictError("Este grupo Postiz já pertence a outro cliente.");
  }

  // Escolha de canal pertence ao grupo em que foi validada: trocar o grupo
  // descarta as escolhas antigas (apontariam para contas de outro grupo);
  // regravar o MESMO grupo preserva o que já estava escolhido.
  const current = await findMapping(scope);
  const keptChannels = selectionsToJson(
    current?.externalId === group.id
      ? readChannelSelections(current.config)
      : {},
  );
  const config: Prisma.InputJsonObject = {
    publishingProvider: input.enabled ? "POSTIZ" : "LEGACY",
    ...(Object.keys(keptChannels).length > 0 ? { channels: keptChannels } : {}),
  };

  const status = input.enabled ? "CONNECTED" : "DISABLED";
  await prisma.clientIntegration.upsert({
    where: {
      clientId_platform: { clientId: scope.clientId, platform: "POSTIZ" },
    },
    create: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      platform: "POSTIZ",
      externalId: group.id,
      externalName: group.name,
      status,
      config,
    },
    update: {
      tenantId: scope.tenantId,
      space: scope.space,
      externalId: group.id,
      externalName: group.name,
      status,
      config,
      lastError: null,
      deletedAt: null,
    },
  });

  return {
    configured: true,
    enabled: input.enabled,
    groupName: group.name,
    status,
  };
}

/** Resolve o group ID exclusivamente do vínculo escopado; nunca aceita integrationId do browser. */
export async function listPostizChannelsForClient(
  scope: PostizClientScope,
  provider: PostizChannelLister = new PostizProvider(),
): Promise<PostizClientChannelsDTO> {
  await assertClientInScope(scope);
  await assertEntitlement(scope);
  const mapping = await findMapping(scope);
  const mode = providerModeFromMapping(mapping);
  // Booleano local, sem rede: a UI precisa separar "LeadForge sem credencial"
  // de "cliente sem configuracao".
  const globalConfigured =
    provider instanceof PostizProvider ? provider.isConfigured() : true;

  if (!mapping?.externalId || mode !== "POSTIZ") {
    return {
      provider: "LEGACY",
      configured: Boolean(mapping?.externalId),
      enabled: false,
      groupName: mapping?.externalName ?? null,
      entitlement: "ACTIVE",
      available: true,
      channels: [],
      selections: {},
      globalConfigured,
    };
  }

  const selections = readChannelSelections(mapping.config);

  try {
    return {
      provider: "POSTIZ",
      configured: true,
      enabled: true,
      groupName: mapping.externalName,
      entitlement: "ACTIVE",
      available: true,
      channels: await provider.listChannels(mapping.externalId),
      selections,
      globalConfigured,
    };
  } catch (error) {
    if (!(error instanceof PostizProviderError)) throw error;
    await logWarn({
      scope: "social-publications.postiz",
      action: "list-channels-failed",
      message: error.message,
      statusCode: error.httpStatus,
      tenantId: scope.tenantId,
      space: scope.space,
      metadata: { clientId: scope.clientId, providerStatus: error.code },
    });
    return {
      provider: "POSTIZ",
      configured: true,
      enabled: true,
      groupName: mapping.externalName,
      entitlement: "ACTIVE",
      available: false,
      channels: [],
      selections,
      globalConfigured,
      error: { status: error.code, message: error.message },
    };
  }
}

/**
 * Grava qual conta do grupo publica num canal. O `externalIntegrationId` que
 * chega do navegador nunca é aceito como verdade: ele precisa reaparecer na
 * resposta de `/integrations?group=...` do grupo vinculado a ESTE cliente
 * (a listagem do provider já refiltra por `customer.id`), com a rede certa,
 * suportada e conectada. Não existe escolha automática: com uma ou com cinco
 * contas, alguém precisa escolher — publicar sem escolha é recusado.
 */
export async function selectPostizChannelForClient(
  scope: PostizClientScope,
  input: {
    channel: SocialPublicationChannelValue;
    externalIntegrationId: string;
  },
  provider: PostizChannelLister = new PostizProvider(),
): Promise<
  PostizChannelSelection & { channel: SocialPublicationChannelValue }
> {
  await assertClientInScope(scope);
  await assertEntitlement(scope);
  const mapping = await findMapping(scope);
  if (!mapping?.externalId || providerModeFromMapping(mapping) !== "POSTIZ") {
    throw new BadRequestError(
      "Ative o Postiz para este cliente antes de escolher a conta do canal.",
    );
  }

  const requestedId = input.externalIntegrationId.trim();
  if (!requestedId) throw new BadRequestError("Selecione uma conta do grupo.");

  const channels = await provider.listChannels(mapping.externalId);
  const match = channels.find(
    (candidate) => candidate.externalIntegrationId === requestedId,
  );
  if (!match) {
    throw new BadRequestError(
      "A conta informada não pertence ao grupo Postiz deste cliente.",
    );
  }
  if (match.network !== input.channel) {
    throw new BadRequestError(
      "A conta informada não pertence à rede selecionada.",
    );
  }
  if (!match.supported) {
    throw new BadRequestError("Esta rede ainda não é publicável pelo Postiz.");
  }
  if (!match.connected) {
    throw new BadRequestError("Esta conta está desconectada no Postiz.");
  }

  const selection: PostizChannelSelection = {
    externalIntegrationId: match.externalIntegrationId,
    displayName: match.displayName,
  };
  // O config do vínculo POSTIZ é escrito só aqui e em
  // `configurePostizClientMapping`, então é reconstruído por inteiro em vez de
  // mesclado — nada a preservar fora destas duas chaves.
  const config: Prisma.InputJsonObject = {
    publishingProvider: "POSTIZ",
    channels: selectionsToJson({
      ...readChannelSelections(mapping.config),
      [input.channel]: selection,
    }),
  };
  await prisma.clientIntegration.update({
    where: { id: mapping.id },
    data: { config },
  });

  return { channel: input.channel, ...selection };
}

/**
 * Resolve a conta que vai receber a publicação, revalidando a escolha
 * persistida contra o Postiz na hora do envio — uma conta removida do grupo,
 * movida para outro cliente ou desconectada falha aqui em vez de publicar no
 * lugar errado. Nunca escolhe sozinha se a escolha não existir.
 */
export async function getPostizPublishTarget(
  scope: PostizClientScope,
  channel: SocialPublicationChannelValue,
  provider: PostizChannelLister = new PostizProvider(),
): Promise<PostizChannelSelection> {
  await assertClientInScope(scope);
  await assertEntitlement(scope);
  const mapping = await findMapping(scope);
  if (!mapping?.externalId || providerModeFromMapping(mapping) !== "POSTIZ") {
    throw new BadRequestError("O Postiz não está ativo para este cliente.");
  }

  const selection = readChannelSelections(mapping.config)[channel];
  if (!selection) {
    throw new BadRequestError(
      "Escolha qual conta do Postiz publica neste canal antes de publicar.",
    );
  }

  const channels = await provider.listChannels(mapping.externalId);
  const match = channels.find(
    (candidate) =>
      candidate.externalIntegrationId === selection.externalIntegrationId,
  );
  if (!match) {
    throw new BadRequestError(
      "A conta escolhida não está mais no grupo Postiz deste cliente. Escolha novamente.",
    );
  }
  if (match.network !== channel || !match.supported) {
    throw new BadRequestError(
      "A conta escolhida não atende mais a esta rede. Escolha novamente.",
    );
  }
  if (!match.connected) {
    throw new BadRequestError(
      "A conta escolhida está desconectada no Postiz. Reconecte-a ou escolha outra.",
    );
  }

  return {
    externalIntegrationId: match.externalIntegrationId,
    displayName: match.displayName,
  };
}
