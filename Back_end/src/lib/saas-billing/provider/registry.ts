import { effectiveSaasBillingMode, type SaasBillingMode } from "../mode";
import { FakeSaasBillingProvider } from "./fake";
import { MercadoPagoSaasProvider } from "./mercadopago";
import type { SaasBillingProvider } from "./types";

let fake: FakeSaasBillingProvider | null = null;
let mercadopago: MercadoPagoSaasProvider | null = null;
let mercadopagoToken: string | undefined;
let mercadopagoMode: "sandbox" | "live" | undefined;

/**
 * Base da API do Mercado Pago só para homologação local: um simulador em
 * `http://127.0.0.1` ou `http://localhost`. Fora de produção e só nesses
 * hosts; qualquer outro valor é ignorado e vale a API real (que o adaptador
 * ainda restringe a conta de teste).
 */
export function localMercadoPagoBase(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  if (env.NODE_ENV === "production") return undefined;
  const raw = env.SAAS_MERCADOPAGO_API_BASE_URL?.trim();
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    return url.protocol === "http:" && local ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Provedor do modo atual. `off` não tem provedor.
 * - `simulated`: provedor falso do processo (segredo de
 *   `SAAS_BILLING_WEBHOOK_SECRET`).
 * - `sandbox` (Feature-022.4): Mercado Pago com `SAAS_MERCADOPAGO_ACCESS_TOKEN`
 *   e `SAAS_MERCADOPAGO_WEBHOOK_SECRET`, credenciais PRÓPRIAS do SaaS (nunca as
 *   da agência). Sem token, sem provedor. O adaptador ainda confere, na
 *   primeira chamada, que a conta é de usuário de teste.
 * - `live` (Feature-033.A1): o mesmo adaptador, em modo `live` (recusa usuário
 *   de teste). `effectiveSaasBillingMode` só devolve `live` com token e segredo
 *   do webhook presentes. Base local da API nunca vale em `live`.
 */
export function getSaasBillingProvider(
  requested?: SaasBillingMode,
  env: Readonly<Record<string, string | undefined>> = process.env,
): SaasBillingProvider | null {
  const mode = effectiveSaasBillingMode(requested, env);
  if (mode === "simulated") {
    fake ??= new FakeSaasBillingProvider({
      webhookSecret: env.SAAS_BILLING_WEBHOOK_SECRET || undefined,
    });
    return fake;
  }
  if (mode === "sandbox" || mode === "live") {
    const token = env.SAAS_MERCADOPAGO_ACCESS_TOKEN?.trim();
    if (!token) return null;
    if (
      !mercadopago ||
      mercadopagoToken !== token ||
      mercadopagoMode !== mode
    ) {
      mercadopagoToken = token;
      mercadopagoMode = mode;
      mercadopago = new MercadoPagoSaasProvider({
        accessToken: token,
        webhookSecret: env.SAAS_MERCADOPAGO_WEBHOOK_SECRET || undefined,
        baseUrl: mode === "sandbox" ? localMercadoPagoBase(env) : undefined,
        mode,
      });
    }
    return mercadopago;
  }
  return null;
}

/** Só para testes: descarta os provedores do processo. */
export function resetSaasBillingProviderForTests(): void {
  fake = null;
  mercadopago = null;
  mercadopagoToken = undefined;
  mercadopagoMode = undefined;
}
