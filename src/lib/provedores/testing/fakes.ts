/**
 * Fixtures de TESTE do Provider Framework (PR 5A) — nunca importadas por
 * código de produção. Provam que o contrato não depende de um provider real
 * nem de rede:
 *
 *  - Software X: 100% MANUAL (sem API);
 *  - Software Y: 100% API;
 *  - Software Z: HYBRID (cria por API, suspende à mão);
 *  - Postiz-like: API sem HTTP (suspender/reativar é interno à LeadForge).
 *
 * As chaves reutilizam valores que JÁ existem em `IntegrationPlatform`
 * (ninguém cria enum só para teste); o registry é injetável, então o nome
 * não importa para o framework.
 */

import type {
  ProviderAdapter,
  ProviderOpContext,
  ProviderRemoteStatus,
  ProvisionProfile,
  ProvisionResult,
} from "../adapter";
import type { ProviderError } from "../errors";
import { createProviderRegistry, type ProviderRegistry } from "../registry";
import type { ProviderDefinition } from "../types";

export const FIXTURE_PLATFORM = {
  X_MANUAL: "GOOGLE_BUSINESS",
  Y_API: "GOOGLE_ADS",
  Z_HYBRID: "META_ADS",
  POSTIZ_LIKE: "FACEBOOK_PAGE",
} as const;

type Method = "provision" | "suspend" | "reactivate" | "cancel" | "readStatus";

export interface FakeCall {
  method: Method;
  externalRef: string | null;
  idempotencyKey: string;
}

export interface FakeAdapterHandle {
  adapter: ProviderAdapter;
  calls: FakeCall[];
  /** Estado "remoto" por conta. */
  remote: Map<string, ProviderRemoteStatus>;
  /** A próxima chamada do método falha com este erro (uma vez). */
  failNext(method: Method, error: ProviderError): void;
  /** TODA chamada do método falha com este erro, até `failAlways(m, null)`. */
  failAlways(method: Method, error: ProviderError | null): void;
  setConfigured(value: boolean): void;
}

export function makeFakeAdapter(
  methods: readonly Method[],
  options: { refPrefix?: string } = {},
): FakeAdapterHandle {
  const calls: FakeCall[] = [];
  const remote = new Map<string, ProviderRemoteStatus>();
  const failures = new Map<Method, ProviderError>();
  const persistent = new Map<Method, ProviderError>();
  const byKey = new Map<string, string>();
  let configured = true;
  let counter = 0;

  const guard = (
    method: Method,
    ref: string | null,
    ctx: ProviderOpContext,
  ) => {
    calls.push({
      method,
      externalRef: ref,
      idempotencyKey: ctx.idempotencyKey,
    });
    const always = persistent.get(method);
    if (always) throw always;
    const failure = failures.get(method);
    if (failure) {
      failures.delete(method);
      throw failure;
    }
  };

  const all: Required<Omit<ProviderAdapter, "isConfigured">> = {
    async provision(
      _profile: ProvisionProfile,
      ctx: ProviderOpContext,
    ): Promise<ProvisionResult> {
      guard("provision", null, ctx);
      // Provider bem-comportado: a mesma chave de idempotência devolve a
      // MESMA conta (nunca cria duas).
      let ref = byKey.get(ctx.idempotencyKey);
      if (!ref) {
        counter += 1;
        ref = `${options.refPrefix ?? "acct"}-${counter}`;
        byKey.set(ctx.idempotencyKey, ref);
      }
      remote.set(ref, "ON");
      return { externalRef: ref, externalName: `Conta ${ref}` };
    },
    async suspend(ref: string, ctx: ProviderOpContext) {
      guard("suspend", ref, ctx);
      remote.set(ref, "OFF");
    },
    async reactivate(ref: string, ctx: ProviderOpContext) {
      guard("reactivate", ref, ctx);
      remote.set(ref, "ON");
    },
    async cancel(ref: string, ctx: ProviderOpContext) {
      guard("cancel", ref, ctx);
      remote.set(ref, "TERMINATED");
    },
    async readStatus(ref: string, ctx: ProviderOpContext) {
      guard("readStatus", ref, ctx);
      return remote.get(ref) ?? "ABSENT";
    },
  };

  const adapter: ProviderAdapter = { isConfigured: () => configured };
  for (const method of methods) {
    (adapter as unknown as Record<string, unknown>)[method] = all[method];
  }

  return {
    adapter,
    calls,
    remote,
    failNext: (method, error) => failures.set(method, error),
    failAlways: (method, error) => {
      if (error) persistent.set(method, error);
      else persistent.delete(method);
    },
    setConfigured: (value) => {
      configured = value;
    },
  };
}

export interface FixtureProviders {
  registry: ProviderRegistry;
  x: ProviderDefinition;
  y: ProviderDefinition;
  z: ProviderDefinition;
  postizLike: ProviderDefinition;
  y_handle: FakeAdapterHandle;
  z_handle: FakeAdapterHandle;
  postizLike_handle: FakeAdapterHandle;
}

export function makeFixtureProviders(): FixtureProviders {
  const yHandle = makeFakeAdapter(
    ["provision", "suspend", "reactivate", "cancel", "readStatus"],
    { refPrefix: "y" },
  );
  const zHandle = makeFakeAdapter(["provision", "readStatus"], {
    refPrefix: "z",
  });
  const pHandle = makeFakeAdapter(["suspend", "reactivate"]);

  const x: ProviderDefinition = {
    key: FIXTURE_PLATFORM.X_MANUAL,
    displayName: "Software X (sem API)",
    capabilities: {
      PROVISION: "MANUAL",
      SUSPEND: "MANUAL",
      REACTIVATE: "MANUAL",
      CANCEL: "MANUAL",
    },
    boundBaseline: "ON",
    cancelFallback: "SUSPEND",
    featureKeys: ["crm.usuarios", "crm.contatos"],
    externalRef: {
      label: "ID da conta no Software X",
      pattern: /^[A-Za-z0-9_-]{3,40}$/,
    },
    manualInstructions: {
      PROVISION: "Criar a conta do cliente no Software X e informar o ID.",
      SUSPEND: "Suspender a conta do cliente no Software X.",
      REACTIVATE: "Reativar a conta do cliente no Software X.",
      CANCEL: "Encerrar a conta do cliente no Software X.",
    },
  };
  const y: ProviderDefinition = {
    key: FIXTURE_PLATFORM.Y_API,
    displayName: "Software Y (API completa)",
    capabilities: {
      PROVISION: "API",
      SUSPEND: "API",
      REACTIVATE: "API",
      CANCEL: "API",
      READ_STATUS: "API",
    },
    boundBaseline: "ON",
    cancelFallback: "SUSPEND",
    manualInstructions: {},
    adapter: () => yHandle.adapter,
  };
  const z: ProviderDefinition = {
    key: FIXTURE_PLATFORM.Z_HYBRID,
    displayName: "Software Z (híbrido)",
    capabilities: {
      PROVISION: "API",
      SUSPEND: "MANUAL",
      REACTIVATE: "MANUAL",
      READ_STATUS: "API",
    },
    boundBaseline: "ON",
    cancelFallback: "SUSPEND",
    manualInstructions: {
      SUSPEND: "Suspender o cliente no painel do Software Z.",
      REACTIVATE: "Reativar o cliente no painel do Software Z.",
    },
    adapter: () => zHandle.adapter,
  };
  const postizLike: ProviderDefinition = {
    key: FIXTURE_PLATFORM.POSTIZ_LIKE,
    displayName: "Provider interno (sem HTTP)",
    capabilities: {
      PROVISION: "MANUAL",
      SUSPEND: "API",
      REACTIVATE: "API",
      CANCEL: "MANUAL",
    },
    boundBaseline: "ON",
    cancelFallback: "SUSPEND",
    manualInstructions: {
      PROVISION: "Criar o grupo do cliente e vincular.",
      CANCEL: "Remover o grupo do cliente.",
    },
    adapter: () => pHandle.adapter,
  };

  return {
    registry: createProviderRegistry([x, y, z, postizLike]),
    x,
    y,
    z,
    postizLike,
    y_handle: yHandle,
    z_handle: zHandle,
    postizLike_handle: pHandle,
  };
}
