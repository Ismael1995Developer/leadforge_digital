/**
 * Filas PRÓPRIAS anteriores ao framework, por provider (5B.1) — o único lugar
 * que sabe que o Bolten tem uma. Os módulos genéricos (custo, resumo, planner)
 * perguntam aqui em vez de testar o nome do provider.
 *
 * Resolução preguiçosa (por chamada): os adaptadores chegam ao ciclo de vida,
 * que por sua vez chama o planner — nada é avaliado na carga do módulo.
 */

import type {
  Prisma,
  PrismaClient,
  ProviderOperationKind,
} from "@prisma/client";
import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";
import { copyBoltenClientActions, type BoltenCopyReport } from "./bolten-copia";
import {
  boltenLegacyAppliedOperations,
  boltenLegacySummary,
  type KeyedAppliedOperation,
} from "./bolten-legado";
import { shadowBoltenClient } from "./bolten-shadow";

type Db = PrismaClient | Prisma.TransactionClient;

export interface LegacyClientScope {
  tenantId: string;
  space: string;
  clientId: string;
}

export interface LegacyQueueSummary {
  pending: number;
  lastApplied: { kind: ProviderOperationKind; appliedAt: Date } | null;
}

export interface LegacyQueueAdapter {
  /** Operações APLICADAS da fila própria do cliente, no formato genérico. */
  appliedOperations(
    db: Db,
    scope: LegacyClientScope,
  ): Promise<KeyedAppliedOperation[]>;
  /** Contadores para o resumo de providers (somente leitura). */
  summary(
    db: Db,
    scope: { tenantId: string; space: string },
  ): Promise<LegacyQueueSummary>;
  /**
   * Modo `framework`: deixa a fila genérica em dia com a própria (cópia
   * idempotente do cliente) ANTES de o planner decidir. Toma os locks na
   * ordem fila própria → cliente+provider.
   */
  beforeFrameworkSync(
    tx: Prisma.TransactionClient,
    scope: LegacyClientScope,
  ): Promise<BoltenCopyReport>;
  /** Modo `shadow`: compara as decisões e registra (somente leitura). */
  shadow(
    input: LegacyClientScope & {
      dealId: string | null;
      lifecycle: CustomerLifecycleState | null;
    },
  ): Promise<unknown>;
}

/** Adaptador da fila própria do provider, ou `null` se ele não tiver uma. */
export function legacyQueueAdapter(key: string): LegacyQueueAdapter | null {
  switch (key) {
    case "BOLTEN":
      return {
        appliedOperations: boltenLegacyAppliedOperations,
        summary: boltenLegacySummary,
        beforeFrameworkSync: (tx, scope) => copyBoltenClientActions(tx, scope),
        shadow: shadowBoltenClient,
      };
    default:
      return null;
  }
}
