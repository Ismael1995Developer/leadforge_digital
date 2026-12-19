import { describe, expect, it } from "vitest";

import {
  readSocialAccountIntent,
  signSocialAccountIntent,
  socialAccountReturnPath,
  type SocialAccountIntent,
} from "./account-intent";
import { newSocialSecret } from "./ticket";

const ENV = { AUTH_SECRET: "a".repeat(40) };
const NOW = 1_800_000_000_000;

function intent(over: Partial<SocialAccountIntent> = {}): SocialAccountIntent {
  return {
    v: 1,
    purpose: "link",
    userId: "user_1",
    provider: "google",
    returnTo: "/flow/configuracoes",
    iat: NOW - 1000,
    ...over,
  };
}

describe("intenção de conta (076.6)", () => {
  it("lê de volta só com o mesmo vínculo e dentro da janela", () => {
    const binding = newSocialSecret();
    const signed = signSocialAccountIntent(intent(), binding, ENV)!;
    expect(readSocialAccountIntent(signed, binding, NOW, ENV)).toEqual(
      intent(),
    );
    // Outro navegador.
    expect(
      readSocialAccountIntent(signed, newSocialSecret(), NOW, ENV),
    ).toBeNull();
    // Vencida (mais de 5 min) ou do futuro.
    expect(
      readSocialAccountIntent(signed, binding, NOW + 5 * 60 * 1000, ENV),
    ).toBeNull();
    expect(
      readSocialAccountIntent(signed, binding, NOW - 2000, ENV),
    ).toBeNull();
    // Outra chave.
    expect(
      readSocialAccountIntent(signed, binding, NOW, {
        AUTH_SECRET: "b".repeat(40),
      }),
    ).toBeNull();
  });

  it("conteúdo trocado não confere", () => {
    const binding = newSocialSecret();
    const signed = signSocialAccountIntent(intent(), binding, ENV)!;
    const [, mac] = signed.split(".");
    const forged = Buffer.from(
      JSON.stringify(intent({ userId: "outra_pessoa" })),
    ).toString("base64url");
    expect(
      readSocialAccountIntent(`${forged}.${mac}`, binding, NOW, ENV),
    ).toBeNull();
    expect(readSocialAccountIntent("lixo", binding, NOW, ENV)).toBeNull();
    expect(readSocialAccountIntent(null, binding, NOW, ENV)).toBeNull();
  });

  it("recusa campos fora da lista e sem AUTH_SECRET", () => {
    const binding = newSocialSecret();
    for (const bad of [
      intent({ purpose: "login" as never }),
      intent({ provider: "github" as never }),
      intent({ returnTo: "https://fora.example" as never }),
      intent({ userId: "a b" }),
      { ...intent(), extra: 1 } as never,
    ]) {
      expect(signSocialAccountIntent(bad, binding, ENV)).toBeNull();
    }
    expect(signSocialAccountIntent(intent(), binding, {})).toBeNull();
    expect(signSocialAccountIntent(intent(), "curto", ENV)).toBeNull();
  });

  it("destino de volta só da lista fechada", () => {
    expect(socialAccountReturnPath("/flow/configuracoes")).toBe(
      "/flow/configuracoes",
    );
    // 076.7: o cadastro também abre o cartão de métodos de acesso.
    expect(socialAccountReturnPath("/cadastro/painel")).toBe(
      "/cadastro/painel",
    );
    for (const raw of [
      "//fora.example",
      "/admin",
      "/cadastro/painel?x=1",
      undefined,
      1,
    ]) {
      expect(socialAccountReturnPath(raw)).toBe("/flow/configuracoes");
    }
  });
});
