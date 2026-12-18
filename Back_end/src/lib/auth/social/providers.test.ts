import { describe, expect, it } from "vitest";

import {
  SOCIAL_PROVIDERS,
  enabledSocialProviders,
  socialProviderByAuthjsId,
} from "./providers";

const full = {
  SOCIAL_LOGIN_GOOGLE_ENABLED: "true",
  AUTH_GOOGLE_ID: "google-id-exemplo",
  AUTH_GOOGLE_SECRET: "google-secret-exemplo",
  SOCIAL_LOGIN_MICROSOFT_ENABLED: "true",
  AUTH_MICROSOFT_ENTRA_ID_ID: "ms-id-exemplo",
  AUTH_MICROSOFT_ENTRA_ID_SECRET: "ms-secret-exemplo",
};

const keys = (env: Record<string, string | undefined>) =>
  enabledSocialProviders(env).map((p) => p.definition.key);

describe("enabledSocialProviders — Feature-076.1", () => {
  it("sem configuração, nenhum provedor (padrão desligado)", () => {
    expect(keys({})).toEqual([]);
  });

  it("com credenciais mas sem a flag, continua desligado", () => {
    expect(keys({ ...full, SOCIAL_LOGIN_GOOGLE_ENABLED: undefined })).toEqual([
      "microsoft",
    ]);
  });

  it("a flag só liga com exatamente 'true'", () => {
    for (const value of ["1", "TRUE", " true", "yes", "on", ""]) {
      expect(
        keys({
          ...full,
          SOCIAL_LOGIN_GOOGLE_ENABLED: value,
          SOCIAL_LOGIN_MICROSOFT_ENABLED: undefined,
        }),
      ).toEqual([]);
    }
  });

  it("flag ligada sem id ou secret fica desligada", () => {
    expect(keys({ ...full, AUTH_GOOGLE_ID: " " })).toEqual(["microsoft"]);
    expect(keys({ ...full, AUTH_MICROSOFT_ENTRA_ID_SECRET: "" })).toEqual([
      "google",
    ]);
  });

  it("liga cada um à parte e devolve as credenciais aparadas", () => {
    expect(keys(full)).toEqual(["google", "microsoft"]);
    const [g] = enabledSocialProviders({
      ...full,
      AUTH_GOOGLE_ID: " google-id-exemplo ",
    });
    expect(g?.clientId).toBe("google-id-exemplo");
  });
});

describe("socialProviderByAuthjsId", () => {
  it("mapeia os ids do Auth.js e recusa os desconhecidos", () => {
    expect(socialProviderByAuthjsId("google")?.key).toBe("google");
    expect(socialProviderByAuthjsId("microsoft-entra-id")?.key).toBe(
      "microsoft",
    );
    expect(socialProviderByAuthjsId("credentials")).toBeNull();
    expect(socialProviderByAuthjsId(undefined)).toBeNull();
  });

  it("ids do registro são únicos", () => {
    const ids = SOCIAL_PROVIDERS.map((p) => p.authjsId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
