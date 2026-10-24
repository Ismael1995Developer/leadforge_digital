/**
 * Adapter Bolten — SOMENTE LEITURA (PR 1). Server-only: lê
 * `BOLTEN_API_KEY` do ambiente e importa o logger (Prisma); nunca importar
 * em componente cliente. Arquitetura, limites e roteiro do teste real em
 * docs/architecture/bolten.md.
 *
 * A LeadForge é a fonte da verdade de cobrança, pagamento, contrato,
 * entitlement, licença e plano. Nada lido daqui decide esses estados.
 */

import { BoltenClient } from "./client";
import {
  BoltenSchemaCache,
  boltenSchemaLoader,
  type BoltenSchemaKind,
} from "./schema-cache";
import type { BoltenEntitySchema } from "./schemas";

export {
  BOLTEN_BASE_URL,
  BOLTEN_DEFAULT_TIMEOUT_MS,
  BoltenClient,
  maskBoltenId,
} from "./client";
export type {
  BoltenCallOptions,
  BoltenClientOptions,
  BoltenEndpoint,
  BoltenLogger,
  BoltenPage,
} from "./client";
export {
  BoltenError,
  classifyBoltenFailure,
  parseRetryAfterSeconds,
} from "./errors";
export type { BoltenErrorCode } from "./errors";
export {
  BOLTEN_SCHEMA_TTL_MS,
  BoltenSchemaCache,
  boltenSchemaLoader,
} from "./schema-cache";
export type { BoltenSchemaKind } from "./schema-cache";
export { isBoltenId } from "./schemas";
export type {
  BoltenDynamicAttribute,
  BoltenEntitySchema,
  BoltenPagination,
  BoltenProject,
  BoltenProjectComponent,
} from "./schemas";

let defaultClient: BoltenClient | undefined;
let defaultSchemaCache: BoltenSchemaCache | undefined;

/** Cliente com a chave do ambiente e o limitador único do processo. */
export function getBoltenClient(): BoltenClient {
  defaultClient ??= new BoltenClient();
  return defaultClient;
}

function schemaCache(): BoltenSchemaCache {
  defaultSchemaCache ??= new BoltenSchemaCache(
    boltenSchemaLoader(getBoltenClient()),
  );
  return defaultSchemaCache;
}

/** Schema de Contacts do componente, com cache de 1 h. */
export function getBoltenContactsSchema(
  componentId: string,
): Promise<BoltenEntitySchema> {
  return schemaCache().get("contacts", componentId);
}

/** Schema de Opportunities do componente, com cache de 1 h. */
export function getBoltenOpportunitiesSchema(
  componentId: string,
): Promise<BoltenEntitySchema> {
  return schemaCache().get("opportunities", componentId);
}

/** Força a releitura do schema (todos, de um tipo, ou de um componente). */
export function invalidateBoltenSchema(
  kind?: BoltenSchemaKind,
  componentId?: string,
): void {
  schemaCache().invalidate(kind, componentId);
}
