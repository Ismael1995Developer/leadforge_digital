import { describe, expect, it } from "vitest";

import {
  buildSocialSignupContext,
  parseSocialSignupContext,
  readSocialSignupContext,
  signSocialSignupContext,
} from "./signup-context";
import { newSocialSecret } from "./ticket";

const ENV = { AUTH_SECRET: "b".repeat(40) };
const CTX = buildSocialSignupContext({
  productKey: "erp_juridico",
  intent: "trial",
  ref: "abcdefgh",
})!;

describe("Feature-076.5 — contexto do cadastro social", () => {
  it("só o contexto da 074 (LegisPro, teste) entra; indicação normalizada", () => {
    expect(CTX).toEqual({
      v: 1,
      productKey: "erp_juridico",
      intent: "trial",
      ref: "ABCDEFGH",
    });
    expect(
      buildSocialSignupContext({
        productKey: "leadforge_flow",
        intent: "trial",
      }),
    ).toBeNull();
    expect(
      buildSocialSignupContext({
        productKey: "erp_juridico",
        intent: "purchase",
      }),
    ).toBeNull();
    expect(
      buildSocialSignupContext({
        productKey: "erp_juridico",
        intent: "trial",
        ref: "inválido!",
      })?.ref,
    ).toBeNull();
  });

  it("assinatura confere só com o MESMO vínculo e o mesmo segredo", () => {
    const binding = newSocialSecret();
    const signed = signSocialSignupContext(CTX, binding, ENV)!;
    expect(readSocialSignupContext(signed, binding, ENV)).toEqual(CTX);
    expect(readSocialSignupContext(signed, newSocialSecret(), ENV)).toBeNull();
    expect(
      readSocialSignupContext(signed, binding, { AUTH_SECRET: "c".repeat(40) }),
    ).toBeNull();
  });

  it("payload trocado, assinatura cortada ou lixo: nulo", () => {
    const binding = newSocialSecret();
    const signed = signSocialSignupContext(CTX, binding, ENV)!;
    const [payload, mac] = signed.split(".") as [string, string];
    const forged = Buffer.from(
      JSON.stringify({ ...CTX, productKey: "leadforge_flow" }),
    ).toString("base64url");
    for (const value of [
      `${forged}.${mac}`,
      `${payload}.${mac.slice(0, -1)}`,
      `${payload}.${mac}.x`,
      payload,
      "",
      "a".repeat(2000),
    ]) {
      expect(readSocialSignupContext(value, binding, ENV)).toBeNull();
    }
  });

  it("sem AUTH_SECRET (ou curto) não assina nem lê: falha fechada", () => {
    const binding = newSocialSecret();
    expect(signSocialSignupContext(CTX, binding, {})).toBeNull();
    expect(
      signSocialSignupContext(CTX, binding, { AUTH_SECRET: "curto" }),
    ).toBeNull();
    const signed = signSocialSignupContext(CTX, binding, ENV)!;
    expect(readSocialSignupContext(signed, binding, {})).toBeNull();
  });

  it("vínculo malformado não assina nem lê", () => {
    expect(signSocialSignupContext(CTX, "curto", ENV)).toBeNull();
    const binding = newSocialSecret();
    const signed = signSocialSignupContext(CTX, binding, ENV)!;
    expect(readSocialSignupContext(signed, "curto", ENV)).toBeNull();
    expect(readSocialSignupContext(signed, undefined, ENV)).toBeNull();
  });

  it("leitura do banco é estrita: campo a mais, versão ou valores fora da lista recusam", () => {
    expect(parseSocialSignupContext(CTX)).toEqual(CTX);
    for (const raw of [
      null,
      [],
      "texto",
      { ...CTX, extra: 1 },
      { ...CTX, v: 2 },
      { ...CTX, productKey: "leadforge_flow" },
      { ...CTX, intent: "purchase" },
      { ...CTX, ref: 12 },
      { ...CTX, ref: "abcdefgh" },
      { v: 1, productKey: "erp_juridico", intent: "trial" },
    ]) {
      expect(parseSocialSignupContext(raw)).toBeNull();
    }
  });
});
