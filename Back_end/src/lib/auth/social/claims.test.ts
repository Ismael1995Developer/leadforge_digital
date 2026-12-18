import { describe, expect, it } from "vitest";

import {
  GOOGLE_ISSUER,
  MICROSOFT_CONSUMER_TENANT_ID,
  audienceMatches,
  googleEmailOwnershipProven,
  isGmailAddress,
  microsoftIssuerTenant,
  normalizeGoogleIssuer,
  socialIdentityFromClaims,
} from "./claims";

const CLIENT = "client-exemplo-076";
const WORK_TID = "11111111-2222-4333-8444-555555555555";
const OTHER_TID = "66666666-7777-4888-9999-aaaaaaaaaaaa";

const google = (over: Record<string, unknown> = {}) => ({
  iss: GOOGLE_ISSUER,
  aud: CLIENT,
  sub: "109876543210987654321",
  email: "Pessoa.Exemplo@gmail.com",
  email_verified: true,
  name: "Pessoa Exemplo",
  ...over,
});

const microsoft = (tid: string, over: Record<string, unknown> = {}) => ({
  iss: `https://login.microsoftonline.com/${tid}/v2.0`,
  aud: CLIENT,
  tid,
  sub: "AAAAAAAAAAAAAAAAAAAAAExemploSubjectEstavel076",
  email: "pessoa@exemplo.com.br",
  name: "Pessoa Exemplo",
  ...over,
});

describe("audienceMatches — Feature-076.1", () => {
  it("aceita aud igual ao client id, em texto ou lista de um", () => {
    expect(audienceMatches({ aud: CLIENT }, CLIENT)).toBe(true);
    expect(audienceMatches({ aud: [CLIENT] }, CLIENT)).toBe(true);
  });

  it("lista com outra audiência só passa com azp igual ao client id", () => {
    expect(audienceMatches({ aud: [CLIENT, "outro"] }, CLIENT)).toBe(false);
    expect(
      audienceMatches({ aud: [CLIENT, "outro"], azp: "outro" }, CLIENT),
    ).toBe(false);
    expect(
      audienceMatches({ aud: [CLIENT, "outro"], azp: CLIENT }, CLIENT),
    ).toBe(true);
  });

  it("recusa aud de outro app, ausente ou client id vazio", () => {
    expect(audienceMatches({ aud: "outro" }, CLIENT)).toBe(false);
    expect(audienceMatches({}, CLIENT)).toBe(false);
    expect(audienceMatches({ aud: "" }, "")).toBe(false);
  });
});

describe("emissores", () => {
  it("normaliza as duas formas do Google e recusa o resto", () => {
    expect(normalizeGoogleIssuer("https://accounts.google.com")).toBe(
      GOOGLE_ISSUER,
    );
    expect(normalizeGoogleIssuer("accounts.google.com")).toBe(GOOGLE_ISSUER);
    expect(normalizeGoogleIssuer("https://accounts.google.com/")).toBeNull();
    expect(normalizeGoogleIssuer("https://evil.example")).toBeNull();
  });

  it("Microsoft: só emissor com tid GUID, nunca o modelo ou common", () => {
    expect(
      microsoftIssuerTenant(
        `https://login.microsoftonline.com/${WORK_TID}/v2.0`,
      ),
    ).toBe(WORK_TID);
    expect(
      microsoftIssuerTenant(
        "https://login.microsoftonline.com/{tenantid}/v2.0",
      ),
    ).toBeNull();
    expect(
      microsoftIssuerTenant("https://login.microsoftonline.com/common/v2.0"),
    ).toBeNull();
    expect(
      microsoftIssuerTenant(`https://sts.windows.net/${WORK_TID}/`),
    ).toBeNull();
    expect(
      microsoftIssuerTenant(
        `https://login.microsoftonline.com.evil.example/${WORK_TID}/v2.0`,
      ),
    ).toBeNull();
  });
});

describe("socialIdentityFromClaims — Google", () => {
  it("monta a identidade por emissor + sub e comprova o e-mail do Gmail", () => {
    const r = socialIdentityFromClaims("google", google(), CLIENT);
    expect(r).toEqual({
      ok: true,
      identity: {
        provider: "google",
        issuer: GOOGLE_ISSUER,
        subject: "109876543210987654321",
        email: "pessoa.exemplo@gmail.com",
        emailOwnershipProven: true,
        name: "Pessoa Exemplo",
        microsoftAccountType: null,
      },
    });
  });

  it("Workspace (hd) não comprova o e-mail: domínio corporativo não basta", () => {
    const r = socialIdentityFromClaims(
      "google",
      google({ email: "pessoa@escritorio.example", hd: "escritorio.example" }),
      CLIENT,
    );
    expect(r.ok && r.identity.emailOwnershipProven).toBe(false);
  });

  it("email_verified diferente de true (falso, texto, ausente) não comprova", () => {
    for (const email_verified of [false, "true", undefined]) {
      const r = socialIdentityFromClaims(
        "google",
        google({ email_verified }),
        CLIENT,
      );
      expect(r.ok && r.identity.emailOwnershipProven).toBe(false);
    }
  });

  it("emissor e audiência errados recusam", () => {
    expect(
      socialIdentityFromClaims(
        "google",
        google({ iss: "https://evil.example" }),
        CLIENT,
      ),
    ).toEqual({ ok: false, reason: "issuer" });
    expect(
      socialIdentityFromClaims("google", google({ aud: "outro" }), CLIENT),
    ).toEqual({ ok: false, reason: "audience" });
  });

  it("sub vazio, com espaço ou longo demais recusa", () => {
    for (const sub of ["", "com espaço", "x".repeat(256), 123]) {
      expect(
        socialIdentityFromClaims("google", google({ sub }), CLIENT),
      ).toEqual({ ok: false, reason: "subject" });
    }
  });

  it("e-mail sem forma de e-mail vira null (não recusa a identidade)", () => {
    const r = socialIdentityFromClaims(
      "google",
      google({ email: "sem-arroba" }),
      CLIENT,
    );
    expect(r.ok && r.identity.email).toBeNull();
    expect(r.ok && r.identity.emailOwnershipProven).toBe(false);
  });
});

// Regra corrigida pelo dono na 076.1: só Gmail, com email_verified === true e
// sem hd, dispensa o código por e-mail. Todo o resto pede verificação.
describe("titularidade do e-mail — só Gmail dispensa a verificação", () => {
  const proven = (provider: "google" | "microsoft", claims: object) => {
    const r = socialIdentityFromClaims(
      provider,
      claims as Record<string, unknown>,
      CLIENT,
    );
    if (!r.ok) throw new Error(`recusado: ${r.reason}`);
    return r.identity.emailOwnershipProven;
  };

  it.each([
    ["Gmail", "pessoa@gmail.com"],
    ["Gmail com maiúsculas", "Pessoa.Exemplo@GMAIL.COM"],
    ["googlemail.com (Gmail antigo)", "pessoa@googlemail.com"],
  ])("dispensa: %s, verificado e sem hd", (_l, email) => {
    expect(proven("google", google({ email }))).toBe(true);
  });

  it.each([
    ["e-mail externo cadastrado no Google", { email: "pessoa@yahoo.com.br" }],
    ["e-mail externo de empresa", { email: "pessoa@escritorio.example" }],
    ["domínio que só termina com gmail", { email: "pessoa@notgmail.com" }],
    ["subdomínio do gmail", { email: "pessoa@mail.gmail.com" }],
    ["gmail como subdomínio de outro", { email: "a@gmail.com.evil.example" }],
    [
      "Workspace (hd) com domínio próprio",
      { email: "a@esc.example", hd: "esc.example" },
    ],
    ["Gmail com hd presente", { hd: "gmail.com" }],
    ["Gmail com hd vazio", { hd: "" }],
    ["Gmail com hd nulo", { hd: null }],
    ["Gmail com email_verified falso", { email_verified: false }],
    ["Gmail com email_verified em texto", { email_verified: "true" }],
    ["Gmail sem email_verified", { email_verified: undefined }],
    ["sem e-mail", { email: undefined }],
    ["e-mail malformado", { email: "gmail.com" }],
  ])("exige verificação: Google, %s", (_l, over) => {
    expect(proven("google", google(over))).toBe(false);
  });

  it.each([
    [
      "pessoal (Outlook)",
      MICROSOFT_CONSUMER_TENANT_ID,
      { email: "a@outlook.com" },
    ],
    [
      "pessoal com endereço Gmail e email_verified",
      MICROSOFT_CONSUMER_TENANT_ID,
      { email: "pessoa@gmail.com", email_verified: true },
    ],
    ["corporativa", WORK_TID, { email: "a@empresa.example" }],
    [
      "corporativa com xms_edov",
      WORK_TID,
      { email: "a@empresa.example", xms_edov: true, email_verified: true },
    ],
  ])("exige verificação: Microsoft %s", (_l, tid, over) => {
    expect(proven("microsoft", microsoft(tid, over))).toBe(false);
  });

  it("isGmailAddress só aceita o domínio exato", () => {
    expect(isGmailAddress("a@gmail.com")).toBe(true);
    expect(isGmailAddress("a@googlemail.com")).toBe(true);
    expect(isGmailAddress("a@gmail.co")).toBe(false);
    expect(isGmailAddress("a@x.gmail.com")).toBe(false);
    expect(isGmailAddress(null)).toBe(false);
  });

  it("googleEmailOwnershipProven: hd presente vence até e-mail Gmail", () => {
    const base = { email_verified: true };
    expect(googleEmailOwnershipProven(base, "a@gmail.com")).toBe(true);
    expect(
      googleEmailOwnershipProven({ ...base, hd: undefined }, "a@gmail.com"),
    ).toBe(false);
  });
});

describe("socialIdentityFromClaims — Microsoft", () => {
  it("conta pessoal: tenant de consumidores, e-mail nunca comprovado", () => {
    const r = socialIdentityFromClaims(
      "microsoft",
      microsoft(MICROSOFT_CONSUMER_TENANT_ID),
      CLIENT,
    );
    expect(r.ok && r.identity).toMatchObject({
      issuer: `https://login.microsoftonline.com/${MICROSOFT_CONSUMER_TENANT_ID}/v2.0`,
      subject: "AAAAAAAAAAAAAAAAAAAAAExemploSubjectEstavel076",
      emailOwnershipProven: false,
      microsoftAccountType: "personal",
    });
  });

  it("conta corporativa: e-mail nunca comprovado, mesmo com xms_edov", () => {
    const r = socialIdentityFromClaims(
      "microsoft",
      microsoft(WORK_TID, { xms_edov: true, email_verified: true }),
      CLIENT,
    );
    expect(r.ok && r.identity).toMatchObject({
      emailOwnershipProven: false,
      microsoftAccountType: "work",
    });
  });

  it("mesmo sub em diretórios diferentes são identidades diferentes", () => {
    const a = socialIdentityFromClaims(
      "microsoft",
      microsoft(WORK_TID),
      CLIENT,
    );
    const b = socialIdentityFromClaims(
      "microsoft",
      microsoft(OTHER_TID),
      CLIENT,
    );
    expect(a.ok && b.ok && a.identity.subject === b.identity.subject).toBe(
      true,
    );
    expect(a.ok && b.ok && a.identity.issuer !== b.identity.issuer).toBe(true);
  });

  it("tid do token diferente do emissor recusa", () => {
    expect(
      socialIdentityFromClaims(
        "microsoft",
        microsoft(WORK_TID, { tid: OTHER_TID }),
        CLIENT,
      ),
    ).toEqual({ ok: false, reason: "tenant" });
  });

  it("emissor modelo, common ou de outro host recusa", () => {
    for (const iss of [
      "https://login.microsoftonline.com/{tenantid}/v2.0",
      "https://login.microsoftonline.com/common/v2.0",
      `https://sts.windows.net/${WORK_TID}/`,
    ]) {
      expect(
        socialIdentityFromClaims(
          "microsoft",
          microsoft(WORK_TID, { iss }),
          CLIENT,
        ),
      ).toEqual({ ok: false, reason: "issuer" });
    }
  });

  it("claims ausentes recusam", () => {
    expect(socialIdentityFromClaims("microsoft", null, CLIENT)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});
