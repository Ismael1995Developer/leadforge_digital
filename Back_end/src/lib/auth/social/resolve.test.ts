import { describe, expect, it } from "vitest";

import type { SocialIdentity } from "./claims";
import {
  SOCIAL_REAUTH_WINDOW_MS,
  canRemoveAccessMethod,
  isRecentReauth,
  resolveSocialIdentity,
  socialIneligibility,
  type ResolveSocialInput,
  type SocialUserFacts,
} from "./resolve";

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);

const identity = (over: Partial<SocialIdentity> = {}): SocialIdentity => ({
  provider: "google",
  issuer: "https://accounts.google.com",
  subject: "sub-exemplo-1",
  email: "pessoa@gmail.com",
  emailOwnershipProven: true,
  name: "Pessoa Exemplo",
  microsoftAccountType: null,
  ...over,
});

const user = (over: Partial<SocialUserFacts> = {}): SocialUserFacts => ({
  id: "user-1",
  active: true,
  kind: "HUMAN",
  isMasterAdmin: false,
  agencyMember: false,
  tenantActive: true,
  twoFactorEnabled: false,
  ...over,
});

const input = (over: Partial<ResolveSocialInput> = {}): ResolveSocialInput => ({
  identity: identity(),
  providerEnabled: true,
  linkedUser: null,
  emailUser: null,
  linkIntent: null,
  sessionUser: null,
  now: NOW,
  ...over,
});

describe("socialIneligibility — Feature-076.1", () => {
  it("IA, Master, equipe da agência, inativo e tenant inativo não usam social", () => {
    expect(socialIneligibility(user({ kind: "AI" }))).toBe("agent");
    expect(socialIneligibility(user({ isMasterAdmin: true }))).toBe(
      "privileged",
    );
    expect(socialIneligibility(user({ agencyMember: true }))).toBe(
      "privileged",
    );
    expect(socialIneligibility(user({ active: false }))).toBe("inactive");
    expect(socialIneligibility(user({ tenantActive: false }))).toBe("inactive");
    expect(socialIneligibility(user())).toBeNull();
  });
});

describe("resolveSocialIdentity — login e cadastro", () => {
  it("provedor desligado recusa antes de qualquer coisa", () => {
    expect(
      resolveSocialIdentity(
        input({ providerEnabled: false, linkedUser: user() }),
      ),
    ).toEqual({ kind: "refuse", reason: "provider_disabled" });
  });

  it("identidade vinculada entra e mantém o 2FA exigido", () => {
    expect(resolveSocialIdentity(input({ linkedUser: user() }))).toEqual({
      kind: "login",
      userId: "user-1",
      requireTwoFactor: false,
    });
    expect(
      resolveSocialIdentity(
        input({ linkedUser: user({ twoFactorEnabled: true }) }),
      ),
    ).toEqual({ kind: "login", userId: "user-1", requireTwoFactor: true });
  });

  it("identidade vinculada a conta suspensa, IA ou privilegiada é recusada", () => {
    for (const [over, reason] of [
      [{ active: false }, "inactive"],
      [{ kind: "AI" as const }, "agent"],
      [{ isMasterAdmin: true }, "privileged"],
      [{ agencyMember: true }, "privileged"],
    ] as const) {
      expect(resolveSocialIdentity(input({ linkedUser: user(over) }))).toEqual({
        kind: "refuse",
        reason,
      });
    }
  });

  it("e-mail de conta existente nunca vincula nem entra", () => {
    const d = resolveSocialIdentity(input({ emailUser: user() }));
    expect(d).toEqual({ kind: "existing_account", disclose: true });
  });

  it("só revela a conta existente a quem o provedor comprovou o e-mail", () => {
    const d = resolveSocialIdentity(
      input({
        identity: identity({ emailOwnershipProven: false }),
        emailUser: user(),
      }),
    );
    expect(d).toEqual({ kind: "existing_account", disclose: false });
  });

  it("e-mail de conta privilegiada também cai em existing_account, sem vínculo", () => {
    const d = resolveSocialIdentity(
      input({ emailUser: user({ isMasterAdmin: true }) }),
    );
    expect(d.kind).toBe("existing_account");
  });

  it("identidade e e-mail novos viram cadastro, com a prova do e-mail", () => {
    expect(resolveSocialIdentity(input())).toEqual({
      kind: "signup",
      emailOwnershipProven: true,
      emailMissing: false,
    });
    expect(
      resolveSocialIdentity(
        input({
          identity: identity({ email: null, emailOwnershipProven: false }),
        }),
      ),
    ).toEqual({
      kind: "signup",
      emailOwnershipProven: false,
      emailMissing: true,
    });
  });
});

describe("resolveSocialIdentity — vínculo", () => {
  const intent = (reauthenticatedAt = NOW - 60_000) => ({
    userId: "user-1",
    reauthenticatedAt,
  });

  it("vincula com sessão do mesmo usuário e reautenticação recente", () => {
    expect(
      resolveSocialIdentity(
        input({ linkIntent: intent(), sessionUser: user() }),
      ),
    ).toEqual({ kind: "link", userId: "user-1" });
  });

  it("reautenticação vencida ou sessão de outro usuário recusa", () => {
    expect(
      resolveSocialIdentity(
        input({
          linkIntent: intent(NOW - SOCIAL_REAUTH_WINDOW_MS - 1),
          sessionUser: user(),
        }),
      ),
    ).toEqual({ kind: "refuse", reason: "reauth_required" });
    expect(
      resolveSocialIdentity(
        input({ linkIntent: intent(), sessionUser: user({ id: "user-2" }) }),
      ),
    ).toEqual({ kind: "refuse", reason: "reauth_required" });
    expect(
      resolveSocialIdentity(input({ linkIntent: intent(), sessionUser: null })),
    ).toEqual({ kind: "refuse", reason: "reauth_required" });
  });

  it("identidade de outra conta não é tomada", () => {
    expect(
      resolveSocialIdentity(
        input({
          linkIntent: intent(),
          sessionUser: user(),
          linkedUser: user({ id: "user-2" }),
        }),
      ),
    ).toEqual({ kind: "refuse", reason: "identity_in_use" });
  });

  it("identidade já vinculada à própria conta não duplica", () => {
    expect(
      resolveSocialIdentity(
        input({
          linkIntent: intent(),
          sessionUser: user(),
          linkedUser: user(),
        }),
      ),
    ).toEqual({ kind: "already_linked", userId: "user-1" });
  });

  it("conta privilegiada não vincula provedor", () => {
    expect(
      resolveSocialIdentity(
        input({
          linkIntent: intent(),
          sessionUser: user({ agencyMember: true }),
        }),
      ),
    ).toEqual({ kind: "refuse", reason: "privileged" });
  });

  it("o vínculo ignora o e-mail: e-mail de outra conta não bloqueia nem junta", () => {
    expect(
      resolveSocialIdentity(
        input({
          linkIntent: intent(),
          sessionUser: user(),
          emailUser: user({ id: "user-9" }),
        }),
      ),
    ).toEqual({ kind: "link", userId: "user-1" });
  });
});

describe("isRecentReauth", () => {
  it("aceita dentro da janela e recusa futuro, vencido e inválido", () => {
    expect(isRecentReauth(NOW, NOW)).toBe(true);
    expect(isRecentReauth(NOW - SOCIAL_REAUTH_WINDOW_MS, NOW)).toBe(true);
    expect(isRecentReauth(NOW - SOCIAL_REAUTH_WINDOW_MS - 1, NOW)).toBe(false);
    expect(isRecentReauth(NOW + 1, NOW)).toBe(false);
    expect(isRecentReauth(Number.NaN, NOW)).toBe(false);
  });
});

describe("canRemoveAccessMethod — último método", () => {
  it("não deixa a conta sem acesso", () => {
    expect(
      canRemoveAccessMethod({
        hasPassword: false,
        identityCount: 1,
        removing: "identity",
      }),
    ).toBe(false);
    expect(
      canRemoveAccessMethod({
        hasPassword: true,
        identityCount: 0,
        removing: "password",
      }),
    ).toBe(false);
  });

  it("permite quando sobra outro método", () => {
    expect(
      canRemoveAccessMethod({
        hasPassword: true,
        identityCount: 1,
        removing: "identity",
      }),
    ).toBe(true);
    expect(
      canRemoveAccessMethod({
        hasPassword: false,
        identityCount: 2,
        removing: "identity",
      }),
    ).toBe(true);
    expect(
      canRemoveAccessMethod({
        hasPassword: true,
        identityCount: 1,
        removing: "password",
      }),
    ).toBe(true);
  });

  it("não remove o que não existe", () => {
    expect(
      canRemoveAccessMethod({
        hasPassword: false,
        identityCount: 2,
        removing: "password",
      }),
    ).toBe(false);
    expect(
      canRemoveAccessMethod({
        hasPassword: true,
        identityCount: 0,
        removing: "identity",
      }),
    ).toBe(false);
  });
});
