import { effectiveSaasBillingMode, type SaasBillingMode } from "../mode";
import { FakeSaasBillingProvider } from "./fake";
import type { SaasBillingProvider } from "./types";

let fake: FakeSaasBillingProvider | null = null;

/**
 * Provedor do modo atual. `off` não tem provedor. `simulated` usa o provedor
 * falso do processo, com o segredo de `SAAS_BILLING_WEBHOOK_SECRET`. Não há
 * provedor real neste ciclo: o modo `live` não existe.
 */
export function getSaasBillingProvider(
  requested?: SaasBillingMode,
  env: Readonly<Record<string, string | undefined>> = process.env,
): SaasBillingProvider | null {
  if (effectiveSaasBillingMode(requested, env) !== "simulated") return null;
  fake ??= new FakeSaasBillingProvider({
    webhookSecret: env.SAAS_BILLING_WEBHOOK_SECRET || undefined,
  });
  return fake;
}

/** Só para testes: descarta o provedor falso do processo. */
export function resetSaasBillingProviderForTests(): void {
  fake = null;
}
