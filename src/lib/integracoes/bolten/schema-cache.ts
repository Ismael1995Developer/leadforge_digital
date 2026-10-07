/**
 * Cache em memória da estrutura dinâmica de Contacts e Opportunities.
 *
 * Por que existe: o nome do atributo é a chave de escrita na Bolten e campo
 * desconhecido é ignorado em silêncio, então toda escrita futura vai
 * precisar do schema. Buscá-lo a cada operação gastaria o limite de 8
 * chamadas por 10 s.
 *
 * - Chave: tipo + componente (`contacts:<id>` ≠ `opportunities:<id>`).
 * - TTL de 1 h; `invalidate()` para forçar a releitura (ex.: a Bolten
 *   recusou um campo).
 * - Uma carga só por chave: chamadas simultâneas esperam a mesma promessa.
 *   Falha não fica em cache.
 * - Invalidação durante uma carga descarta o resultado dela (não volta para
 *   o cache um schema pedido antes da invalidação).
 * - O valor guardado é congelado: quem recebe não altera o de outro.
 *
 * Por processo, sem Redis. Cópia duplicada num segundo bundle só custa uma
 * leitura a mais — diferente do limitador, aqui não há risco.
 */

import type { BoltenClient } from "./client";
import { BoltenError } from "./errors";
import { isBoltenId, type BoltenEntitySchema } from "./schemas";

export type BoltenSchemaKind = "contacts" | "opportunities";

export const BOLTEN_SCHEMA_TTL_MS = 60 * 60 * 1000;
/** Teto de entradas — o mais antigo sai primeiro. */
export const BOLTEN_SCHEMA_CACHE_MAX_ENTRIES = 500;

export type BoltenSchemaLoader = (
  kind: BoltenSchemaKind,
  componentId: string,
) => Promise<BoltenEntitySchema>;

export interface BoltenSchemaCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

interface Entry {
  value: BoltenEntitySchema;
  expiresAt: number;
}

function cacheKey(kind: BoltenSchemaKind, componentId: string): string {
  return `${kind}:${componentId.toLowerCase()}`;
}

function freezeSchema(schema: BoltenEntitySchema): BoltenEntitySchema {
  for (const attribute of schema.attributes) {
    if (attribute.availableValues) Object.freeze(attribute.availableValues);
    Object.freeze(attribute);
  }
  Object.freeze(schema.attributes);
  return Object.freeze(schema);
}

/** Liga o cache ao cliente: cada tipo lê do endpoint de schema certo. */
export function boltenSchemaLoader(client: BoltenClient): BoltenSchemaLoader {
  return (kind, componentId) =>
    kind === "contacts"
      ? client.getContactsSchema(componentId)
      : client.getOpportunitiesSchema(componentId);
}

export class BoltenSchemaCache {
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, Promise<BoltenEntitySchema>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  /** Muda a cada invalidação — carga iniciada antes dela não grava. */
  private generation = 0;

  constructor(
    private readonly load: BoltenSchemaLoader,
    options: BoltenSchemaCacheOptions = {},
  ) {
    this.ttlMs = options.ttlMs ?? BOLTEN_SCHEMA_TTL_MS;
    this.maxEntries = Math.max(
      1,
      options.maxEntries ?? BOLTEN_SCHEMA_CACHE_MAX_ENTRIES,
    );
    this.now = options.now ?? Date.now;
  }

  async get(
    kind: BoltenSchemaKind,
    componentId: string,
  ): Promise<BoltenEntitySchema> {
    if (!isBoltenId(componentId)) {
      throw new BoltenError({ code: "VALIDATION_ERROR" });
    }
    const key = cacheKey(kind, componentId);

    const hit = this.entries.get(key);
    if (hit && hit.expiresAt > this.now()) return hit.value;
    if (hit) this.entries.delete(key);

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const generation = this.generation;
    const request: Promise<BoltenEntitySchema> = this.load(kind, componentId)
      .then((value) => {
        const frozen = freezeSchema(value);
        if (generation === this.generation) this.store(key, frozen);
        return frozen;
      })
      .finally(() => {
        if (this.inFlight.get(key) === request) this.inFlight.delete(key);
      });
    this.inFlight.set(key, request);
    return request;
  }

  /**
   * Sem argumentos: tudo. Só `kind`: todos os componentes daquele tipo.
   * `kind` + `componentId`: só aquela entrada.
   */
  invalidate(kind?: BoltenSchemaKind, componentId?: string): void {
    this.generation += 1;
    if (!kind) {
      this.entries.clear();
      this.inFlight.clear();
      return;
    }
    const matches = componentId
      ? (key: string) => key === cacheKey(kind, componentId)
      : (key: string) => key.startsWith(`${kind}:`);
    for (const key of [...this.entries.keys()]) {
      if (matches(key)) this.entries.delete(key);
    }
    for (const key of [...this.inFlight.keys()]) {
      if (matches(key)) this.inFlight.delete(key);
    }
  }

  private store(key: string, value: BoltenEntitySchema): void {
    this.entries.delete(key);
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }
}
