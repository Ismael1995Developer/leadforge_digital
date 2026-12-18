import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  emailTrialClaim,
  providerTrialClaim,
  trialClaimExpiresAt,
  trialClaimKeyringFromEnv,
  type TrialClaimKeyring,
} from "./trial-claim";

const SECRET = "s".repeat(40);
const OLD = "o".repeat(40);
const ring = trialClaimKeyringFromEnv({
  TRIAL_CLAIM_HMAC_SECRET: SECRET,
}) as TrialClaimKeyring;

describe("trialClaimKeyringFromEnv — Feature-076.2", () => {
  it("segredo atual com versão padrão 1", () => {
    expect(ring).toEqual({
      current: { version: 1, secret: SECRET },
      previous: null,
    });
  });

  it.each([
    ["sem segredo", {}],
    ["segredo curto", { TRIAL_CLAIM_HMAC_SECRET: "curto" }],
    [
      "versão zero",
      { TRIAL_CLAIM_HMAC_SECRET: SECRET, TRIAL_CLAIM_HMAC_KEY_VERSION: "0" },
    ],
    [
      "versão texto",
      { TRIAL_CLAIM_HMAC_SECRET: SECRET, TRIAL_CLAIM_HMAC_KEY_VERSION: "v2" },
    ],
    [
      "anterior igual ao atual",
      {
        TRIAL_CLAIM_HMAC_SECRET: SECRET,
        TRIAL_CLAIM_HMAC_SECRET_PREVIOUS: SECRET,
        TRIAL_CLAIM_HMAC_KEY_VERSION: "2",
      },
    ],
    [
      "anterior na versão 1 (não há versão 0)",
      {
        TRIAL_CLAIM_HMAC_SECRET: SECRET,
        TRIAL_CLAIM_HMAC_SECRET_PREVIOUS: OLD,
      },
    ],
    [
      "anterior curto",
      {
        TRIAL_CLAIM_HMAC_SECRET: SECRET,
        TRIAL_CLAIM_HMAC_SECRET_PREVIOUS: "x",
        TRIAL_CLAIM_HMAC_KEY_VERSION: "2",
      },
    ],
  ])("recusa (null): %s", (_l, env) => {
    expect(trialClaimKeyringFromEnv(env)).toBeNull();
  });

  it("rotação: atual na versão 2, anterior na 1", () => {
    expect(
      trialClaimKeyringFromEnv({
        TRIAL_CLAIM_HMAC_SECRET: SECRET,
        TRIAL_CLAIM_HMAC_SECRET_PREVIOUS: OLD,
        TRIAL_CLAIM_HMAC_KEY_VERSION: "2",
      }),
    ).toEqual({
      current: { version: 2, secret: SECRET },
      previous: { version: 1, secret: OLD },
    });
  });
});

describe("emailTrialClaim", () => {
  it("HMAC-SHA256 do e-mail canônico com prefixo de tipo, em hex", () => {
    const r = emailTrialClaim(ring, "Pessoa.Exemplo+teste@GoogleMail.com");
    const expected = createHmac("sha256", SECRET)
      .update("email\npessoaexemplo@gmail.com")
      .digest("hex");
    expect(r).toEqual({
      kind: "email",
      write: { keyVersion: 1, digest: expected },
      check: [{ keyVersion: 1, digest: expected }],
    });
    expect(r!.write.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("variações do mesmo Gmail dão o mesmo digest; e-mails diferentes não", () => {
    const a = emailTrialClaim(ring, "pessoa.exemplo@gmail.com")!.write.digest;
    expect(
      emailTrialClaim(ring, "PessoaExemplo+x@gmail.com")!.write.digest,
    ).toBe(a);
    expect(
      emailTrialClaim(ring, "p.essoaexemplo@googlemail.com")!.write.digest,
    ).toBe(a);
    expect(
      emailTrialClaim(ring, "pessoa.exemplo@yahoo.com")!.write.digest,
    ).not.toBe(a);
  });

  it("não guarda o e-mail em lugar nenhum do resultado", () => {
    const r = emailTrialClaim(ring, "pessoa.exemplo@gmail.com");
    expect(JSON.stringify(r)).not.toMatch(/pessoa|gmail/);
  });

  it("segredo diferente, digest diferente", () => {
    const other = trialClaimKeyringFromEnv({
      TRIAL_CLAIM_HMAC_SECRET: OLD,
    }) as TrialClaimKeyring;
    expect(emailTrialClaim(other, "a@b.com")!.write.digest).not.toBe(
      emailTrialClaim(ring, "a@b.com")!.write.digest,
    );
  });

  it("na rotação confere as duas versões e grava com a atual", () => {
    const rotated = trialClaimKeyringFromEnv({
      TRIAL_CLAIM_HMAC_SECRET: SECRET,
      TRIAL_CLAIM_HMAC_SECRET_PREVIOUS: OLD,
      TRIAL_CLAIM_HMAC_KEY_VERSION: "2",
    }) as TrialClaimKeyring;
    const r = emailTrialClaim(rotated, "a@b.com")!;
    expect(r.write.keyVersion).toBe(2);
    expect(r.check.map((c) => c.keyVersion)).toEqual([2, 1]);
    expect(r.check[1]!.digest).toBe(
      emailTrialClaim(
        trialClaimKeyringFromEnv({
          TRIAL_CLAIM_HMAC_SECRET: OLD,
        }) as TrialClaimKeyring,
        "a@b.com",
      )!.write.digest,
    );
  });

  it.each([["sem arroba"], [""], [null], ["+tag@gmail.com"]])(
    "e-mail inválido devolve null: %s",
    (raw) => {
      expect(emailTrialClaim(ring, raw)).toBeNull();
    },
  );
});

describe("providerTrialClaim", () => {
  it("emissor + subject, separado do tipo e-mail", () => {
    const r = providerTrialClaim(ring, "https://accounts.google.com", "1234")!;
    expect(r.kind).toBe("provider");
    expect(r.write.digest).toBe(
      createHmac("sha256", SECRET)
        .update("provider\nhttps://accounts.google.com\n1234")
        .digest("hex"),
    );
  });

  it("mesmo sub em emissores diferentes dá digests diferentes", () => {
    const a = providerTrialClaim(
      ring,
      "https://login.microsoftonline.com/a/v2.0",
      "s",
    )!;
    const b = providerTrialClaim(
      ring,
      "https://login.microsoftonline.com/b/v2.0",
      "s",
    )!;
    expect(a.write.digest).not.toBe(b.write.digest);
  });

  it.each([
    ["emissor sem https", "accounts.google.com", "1"],
    ["subject com quebra de linha", "https://accounts.google.com", "1\n2"],
    ["subject vazio", "https://accounts.google.com", ""],
  ])("recusa: %s", (_l, iss, sub) => {
    expect(providerTrialClaim(ring, iss, sub)).toBeNull();
  });
});

describe("trialClaimExpiresAt", () => {
  it("24 meses depois, em UTC", () => {
    expect(
      trialClaimExpiresAt(new Date("2026-12-18T10:00:00Z")).toISOString(),
    ).toBe("2028-12-18T10:00:00.000Z");
  });
});
