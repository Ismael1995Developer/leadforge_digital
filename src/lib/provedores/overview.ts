/**
 * Resumo dos providers para a tela Configurações → Provedores (PR 5A.8) —
 * SOMENTE LEITURA. Nunca devolve segredo, id de conta, e-mail nem payload:
 * só o que o admin precisa para ver o estado de cada provider (modo,
 * capabilities, configuração OK/ausente, contadores e a última ação).
 *
 * O Bolten aparece como provider LEGADO: o resumo vem da fila própria dele
 * (`BoltenProjectAction`, apenas leitura) e a operação continua na tela
 * existente de custos externos.
 */

import { prisma } from "@/lib/prisma";
import { asIntegrationPlatform } from "./client-providers";
import { enabledProviderPlatforms } from "./flag";
import {
  currentProviderRegistry,
  deriveProviderMode,
  type ProviderRegistry,
} from "./registry";
import type {
  ProviderCapability,
  ProviderDefinition,
  ProviderDerivedMode,
  ProviderExecution,
  ProviderOperationKind,
} from "./types";

export interface ProviderOverview {
  platform: string;
  /** Nome INTERNO (a tela é só de admin; o cliente nunca vê). */
  displayName: string;
  mode: ProviderDerivedMode;
  legacyQueue: boolean;
  /** A plataforma está na trava `PROVIDER_OPERATIONS_ENABLED`? */
  enabled: boolean;
  /** Credencial/configuração do servidor OK; `null` = provider sem API. */
  configured: boolean | null;
  capabilities: {
    capability: ProviderCapability;
    execution: ProviderExecution;
  }[];
  boundClients: number;
  pending: number;
  escalated: number;
  outcomeUnknown: number;
  /** Maior número de tentativas entre as pendentes. */
  maxAttempts: number;
  lastAction: {
    kind: ProviderOperationKind;
    at: string;
    execution: ProviderExecution;
  } | null;
  /** Onde operar um provider legado. */
  legacyHint: string | null;
}

const BOLTEN_HINT =
  "As ações do Bolten seguem na tela Configurações → Precificação → Custos externos → Ações Bolten.";

function isConfigured(def: ProviderDefinition): boolean | null {
  if (!def.adapter) return null;
  try {
    return def.adapter().isConfigured();
  } catch {
    return false;
  }
}

async function legacyOverview(
  scope: { tenantId: string; space: string },
  def: ProviderDefinition,
): Promise<Pick<ProviderOverview, "boundClients" | "pending" | "lastAction">> {
  const platform = asIntegrationPlatform(def.key);
  const [boundClients, pending, last] = await Promise.all([
    platform
      ? prisma.clientIntegration.count({
          where: {
            ...scope,
            platform,
            deletedAt: null,
            externalId: { not: null },
          },
        })
      : 0,
    def.key === "BOLTEN"
      ? prisma.boltenProjectAction.count({
          where: { ...scope, status: "PENDING" },
        })
      : 0,
    def.key === "BOLTEN"
      ? prisma.boltenProjectAction.findFirst({
          where: { ...scope, status: "APPLIED", appliedAt: { not: null } },
          orderBy: { appliedAt: "desc" },
          select: { action: true, appliedAt: true },
        })
      : null,
  ]);
  return {
    boundClients,
    pending,
    lastAction:
      last?.appliedAt != null
        ? {
            kind:
              last.action === "DEACTIVATE_PROJECT" ? "SUSPEND" : "REACTIVATE",
            at: last.appliedAt.toISOString(),
            execution: "MANUAL",
          }
        : null,
  };
}

export async function getProvidersOverview(
  scope: { tenantId: string; space: string },
  options: { registry?: ProviderRegistry; enabled?: ReadonlySet<string> } = {},
): Promise<ProviderOverview[]> {
  const enabled = options.enabled ?? enabledProviderPlatforms();
  const defs = (options.registry ?? currentProviderRegistry()).list();
  const out: ProviderOverview[] = [];

  for (const def of defs) {
    const base = {
      platform: def.key,
      displayName: def.displayName,
      mode: deriveProviderMode(def),
      legacyQueue: def.legacyQueue === true,
      enabled: !def.legacyQueue && enabled.has(def.key),
      configured: isConfigured(def),
      capabilities: (
        Object.entries(def.capabilities) as [
          ProviderCapability,
          ProviderExecution,
        ][]
      ).map(([capability, execution]) => ({ capability, execution })),
    };

    if (def.legacyQueue) {
      const legacy = await legacyOverview(scope, def);
      out.push({
        ...base,
        ...legacy,
        escalated: 0,
        outcomeUnknown: 0,
        maxAttempts: 0,
        legacyHint: def.key === "BOLTEN" ? BOLTEN_HINT : null,
      });
      continue;
    }

    const platform = asIntegrationPlatform(def.key);
    if (!platform) continue;
    const where = { ...scope, platform };
    const [boundClients, pending, escalated, outcomeUnknown, attempts, last] =
      await Promise.all([
        prisma.clientIntegration.count({
          where: { ...where, deletedAt: null, externalId: { not: null } },
        }),
        prisma.providerOperation.count({
          where: { ...where, status: "PENDING" },
        }),
        prisma.providerOperation.count({
          where: { ...where, status: "PENDING", escalatedAt: { not: null } },
        }),
        prisma.providerOperation.count({
          where: { ...where, status: "PENDING", outcomeUnknown: true },
        }),
        prisma.providerOperation.aggregate({
          where: { ...where, status: "PENDING" },
          _max: { attempts: true },
        }),
        prisma.providerOperation.findFirst({
          where: { ...where, status: "APPLIED", appliedAt: { not: null } },
          orderBy: { appliedAt: "desc" },
          select: { kind: true, appliedAt: true, executionMode: true },
        }),
      ]);
    out.push({
      ...base,
      boundClients,
      pending,
      escalated,
      outcomeUnknown,
      maxAttempts: attempts._max.attempts ?? 0,
      lastAction:
        last?.appliedAt != null
          ? {
              kind: last.kind,
              at: last.appliedAt.toISOString(),
              execution: last.executionMode,
            }
          : null,
      legacyHint: null,
    });
  }
  return out;
}
