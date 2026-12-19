/**
 * Feature-076 — registro dos provedores de login social. Módulo PURO.
 *
 * Cada provedor só fica ligado com a flag em `"true"` E com client id e secret
 * preenchidos. Qualquer outro valor (ausente, "1", "TRUE", espaço) desliga:
 * o padrão é desligado. Provedor novo = uma entrada aqui, a regra de
 * titularidade do e-mail dele (`claims.ts`) e a configuração.
 */

export type SocialProviderKey = "google" | "microsoft";

export interface SocialProviderDefinition {
  key: SocialProviderKey;
  /** Id do provedor no Auth.js (caminho `/api/auth/callback/<id>`). */
  authjsId: string;
  label: string;
  envClientId: string;
  envClientSecret: string;
  envEnabled: string;
}

export const SOCIAL_PROVIDERS: readonly SocialProviderDefinition[] = [
  {
    key: "google",
    authjsId: "google",
    label: "Google",
    envClientId: "AUTH_GOOGLE_ID",
    envClientSecret: "AUTH_GOOGLE_SECRET",
    envEnabled: "SOCIAL_LOGIN_GOOGLE_ENABLED",
  },
  {
    key: "microsoft",
    authjsId: "microsoft-entra-id",
    label: "Microsoft",
    envClientId: "AUTH_MICROSOFT_ENTRA_ID_ID",
    envClientSecret: "AUTH_MICROSOFT_ENTRA_ID_SECRET",
    envEnabled: "SOCIAL_LOGIN_MICROSOFT_ENABLED",
  },
];

type Env = Record<string, string | undefined>;

export interface EnabledSocialProvider {
  definition: SocialProviderDefinition;
  clientId: string;
  clientSecret: string;
}

/** Provedores ligados, na ordem do registro. Sem configuração: lista vazia. */
export function enabledSocialProviders(env: Env): EnabledSocialProvider[] {
  const out: EnabledSocialProvider[] = [];
  for (const definition of SOCIAL_PROVIDERS) {
    if (env[definition.envEnabled] !== "true") continue;
    const clientId = env[definition.envClientId]?.trim() ?? "";
    const clientSecret = env[definition.envClientSecret]?.trim() ?? "";
    if (!clientId || !clientSecret) continue;
    out.push({ definition, clientId, clientSecret });
  }
  return out;
}

/** O que a tela pode saber de um provedor ligado: nunca id nem segredo. */
export interface PublicSocialProvider {
  key: SocialProviderKey;
  label: string;
}

/**
 * Feature-076.7: provedores para os botões, lidos no servidor a cada página.
 * Só os ligados E configurados (a mesma régua do `iniciar` e do callback):
 * sem as variáveis da Microsoft, só o Google aparece.
 */
export function publicSocialProviders(env: Env): PublicSocialProvider[] {
  return enabledSocialProviders(env).map(({ definition }) => ({
    key: definition.key,
    label: definition.label,
  }));
}

/** Chave interna a partir do id do Auth.js; desconhecido devolve `null`. */
export function socialProviderByAuthjsId(
  authjsId: string | null | undefined,
): SocialProviderDefinition | null {
  return SOCIAL_PROVIDERS.find((p) => p.authjsId === authjsId) ?? null;
}
