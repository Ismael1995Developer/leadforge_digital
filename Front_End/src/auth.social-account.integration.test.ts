/**
 * Feature-076.6 — segurança da conta de ponta a ponta: rotas do painel com a
 * sessão simulada, ida ao provedor pelo handler REAL do Auth.js
 * (`/api/auth/[...nextauth]`, com o contexto da 076.4) e banco de teste.
 *
 * PROVEDOR SIMULADO: servidor OIDC falso por `fetch` (chaves próprias), como
 * na 076.4 e na 076.5. Nenhum login real com Google ou Microsoft.
 *
 * Cobre: listar; vincular com reautenticação (senha, 2FA, novo login no
 * provedor); recusas (senha errada, identidade de outra conta, Master,
 * intenção de outro navegador ou vencida, sessão trocada, CSRF); replay e
 * concorrência na confirmação e no desvincular; regra do último método;
 * desligar o 2FA de conta só social; registro do teste da identidade nova com
 * a retenção original; primeira senha pela redefinição (`hasPassword`);
 * avisos ao titular e trilha.
 */

import bcrypt from "bcryptjs";
import { authenticator } from "otplib";
import { NextRequest } from "next/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const ENV = vi.hoisted(() => {
  const env = {
    AUTH_SECRET: "a".repeat(40),
    AUTH_URL: "http://localhost:3000",
    AUTH_TRUST_HOST: "true",
    SOCIAL_LOGIN_GOOGLE_ENABLED: "true",
    AUTH_GOOGLE_ID: "google-client-exemplo",
    AUTH_GOOGLE_SECRET: "google-secret-exemplo",
    SOCIAL_LOGIN_MICROSOFT_ENABLED: "true",
    AUTH_MICROSOFT_ENTRA_ID_ID: "ms-client-exemplo",
    AUTH_MICROSOFT_ENTRA_ID_SECRET: "ms-secret-exemplo",
  };
  Object.assign(process.env, env);
  return env;
});

const session = vi.hoisted(() => ({
  current: null as null | { user: { id: string; role: string } },
}));

vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));
// Só a sessão do painel é simulada; o handler do Auth.js é o real.
vi.mock("@/auth", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/auth")>();
  return { ...mod, auth: vi.fn(async () => session.current) };
});

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { encryptTotpSecret, hashBackupCodes } from "@backend/lib/2fa/service";
import { createResetToken } from "@backend/lib/auth/reset";
import { clearRemoteJwksCache } from "@backend/lib/auth/social/id-token";
import { signSocialAccountIntent } from "@backend/lib/auth/social/account-intent";
import { unlinkSocialIdentity } from "@backend/lib/auth/social/account";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { canLoginWithPassword } from "@backend/lib/usuarios/types";
import {
  TEST_TRIAL_CLAIM_SECRET,
  enableTrialClaimsForTests,
} from "@backend/lib/saas-signup/trial-claim-test-support";
import {
  providerTrialClaim,
  trialClaimExpiresAt,
} from "@backend/lib/saas-signup/trial-claim";
import { requireTestDatabaseUrl } from "../../test/guard-database";
import { GET as listar } from "./app/api/painel/conta/identidades/route";
import { POST as iniciarConta } from "./app/api/painel/conta/identidades/iniciar/route";
import { POST as confirmar } from "./app/api/painel/conta/identidades/confirmar/route";
import { POST as desvincular } from "./app/api/painel/conta/identidades/desvincular/route";
import { POST as desligar2fa } from "./app/api/painel/conta/2fa/disable/route";
import { POST as redefinir } from "./app/api/auth/redefinir/route";
import {
  approve,
  Browser,
  callback,
  codes,
  fakeFetch,
  googleClaims,
  MS,
  msClaims,
  ORIGIN,
  pathOf,
  signinAt,
  socialFlow,
  start,
  usedIps,
  WORK_TID,
} from "./auth.social.test-support";

requireTestDatabaseUrl();

const RUN = `t766${Date.now()}`;
const PASSWORD = "s".repeat(24);
const GOOGLE_ISS = "https://accounts.google.com";

// ------------------------------------------------------------- dados ------
const userIds: string[] = [];
const tenantIds: string[] = [];
let clientTenantId = "";

async function makeUser(opts: {
  tag: string;
  password?: boolean;
  identities?: { provider: "google" | "microsoft"; subject: string }[];
  totpSecret?: string;
  backup?: string;
  master?: boolean;
  tenantRole?: string;
  tenantId?: string;
  /**
   * Conta de cadastro SaaS ainda sem escritório: rascunho do cadastro e
   * nenhum vínculo. (Sem o rascunho, a regra do login trata como agência.)
   */
  noTenant?: boolean;
}) {
  const withPassword = opts.password ?? true;
  const user = await prisma.user.create({
    data: {
      email: `${RUN}-${opts.tag}@exemplo.test`,
      password: withPassword ? await bcrypt.hash(PASSWORD, 4) : null,
      hasPassword: withPassword,
      name: `Pessoa ${opts.tag}`,
      role: "admin",
      emailVerifiedAt: new Date(),
      adultDeclaredAt: new Date(),
      isMasterAdmin: opts.master ?? false,
      ...(opts.totpSecret
        ? {
            twoFactorEnabled: true,
            twoFactorSecret: encryptTotpSecret(opts.totpSecret),
            twoFactorBackupCodes: opts.backup
              ? await hashBackupCodes([opts.backup])
              : [],
          }
        : {}),
    },
  });
  userIds.push(user.id);
  if (opts.noTenant) {
    await prisma.saasSignupDraft.create({
      data: {
        userId: user.id,
        organizationName: `${RUN} escritório`,
        productKey: "erp_juridico",
      },
    });
  } else {
    await prisma.tenantMembership.create({
      data: {
        tenantId: opts.tenantId ?? clientTenantId,
        userId: user.id,
        role: opts.tenantRole ?? "member",
      },
    });
  }
  for (const identity of opts.identities ?? []) {
    await prisma.userIdentity.create({
      data: {
        userId: user.id,
        provider: identity.provider,
        issuer:
          identity.provider === "google"
            ? GOOGLE_ISS
            : `${MS}/${WORK_TID}/v2.0`,
        subject: identity.subject,
      },
    });
  }
  return user;
}

function loginAs(userId: string | null) {
  session.current = userId ? { user: { id: userId, role: "admin" } } : null;
}

const SAME_ORIGIN = {
  "content-type": "application/json",
  origin: ORIGIN,
  "sec-fetch-site": "same-origin",
};

type Handler = (req: NextRequest) => Promise<Response>;

async function api(
  b: Browser,
  handler: Handler,
  body: unknown = {},
  extra: Record<string, string> = SAME_ORIGIN,
) {
  const res = await handler(
    new NextRequest(`${ORIGIN}/api/painel/conta/identidades`, {
      method: "POST",
      headers: b.headers(extra),
      body: JSON.stringify(body),
    }),
  );
  b.store(res);
  return res;
}

/** Painel → iniciar → Auth.js → provedor → callback. Devolve o destino. */
async function accountFlow(
  b: Browser,
  provider: "google" | "microsoft",
  claims: ReturnType<typeof googleClaims>,
  body: Record<string, unknown>,
) {
  const startRes = await api(b, iniciarConta, { provider, ...body });
  if (startRes.status !== 200) return { status: startRes.status, location: "" };
  const authjsId = provider === "google" ? "google" : "microsoft-entra-id";
  const authorize = await signinAt(b, authjsId);
  const code = approve(authorize, claims);
  const raw = await callback(b, authjsId, {
    code,
    state: authorize.searchParams.get("state")!,
  });
  return { status: 200, location: pathOf(new URL(raw, ORIGIN)) };
}

async function identitiesOf(userId: string) {
  return prisma.userIdentity.findMany({ where: { userId } });
}

const lastEmail = () =>
  JSON.stringify(vi.mocked(sendEmail).mock.calls.at(-1)?.[0] ?? {});

/** Código da reautenticação no último e-mail (conta sem 2FA). */
function lastReauthCode(): string {
  const mail = vi.mocked(sendEmail).mock.calls.at(-1)?.[0] as
    { text?: string; to?: string } | undefined;
  const found = /segurança da sua conta: (\d{6})/.exec(mail?.text ?? "");
  if (!found) throw new Error("e-mail com código não encontrado");
  return found[1]!;
}

beforeAll(async () => {
  const t = await prisma.tenant.create({
    data: { slug: `${RUN}-cliente`, name: "Escritório cliente" },
  });
  tenantIds.push(t.id);
  clientTenantId = t.id;
  await prisma.tenant.upsert({
    where: { id: getDefaultTenantId() },
    update: {},
    create: {
      id: getDefaultTenantId(),
      slug: `${RUN}-agencia`,
      name: "Agência",
    },
  });
});

beforeEach(() => {
  codes.clear();
  clearRemoteJwksCache();
  vi.stubGlobal("fetch", fakeFetch);
  vi.mocked(sendEmail).mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(process.env, ENV);
  loginAs(null);
});

afterAll(async () => {
  await prisma.socialAuthTicket.deleteMany({
    where: {
      OR: [{ userId: { in: userIds } }, { subject: { startsWith: RUN } }],
    },
  });
  await prisma.userActivityEvent.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.userAccessEvent.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { key: { contains: RUN } },
        ...userIds.map((id) => ({ key: { endsWith: `:${id}` } })),
        ...[...usedIps].map((ip) => ({ key: { endsWith: `:${ip}` } })),
      ],
    },
  });
  await prisma.passwordResetToken.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

// ================================================================ testes ==

describe("076.6 listar e vincular", () => {
  it("lista só o que a conta tem e oferece só provedores ligados", async () => {
    const user = await makeUser({
      tag: "lista",
      identities: [{ provider: "google", subject: `${RUN}lista` }],
    });
    loginAs(user.id);
    const res = await listar(
      new NextRequest(`${ORIGIN}/api/painel/conta/identidades`, {
        headers: new Browser().headers(),
      }),
    );
    expect(res.status).toBe(200);
    const view = await res.json();
    expect(view.hasPassword).toBe(true);
    expect(view.identities).toHaveLength(1);
    expect(view.identities[0].provider).toBe("google");
    expect(JSON.stringify(view)).not.toContain(`${RUN}lista`); // sem subject
    expect(view.linkable.map((p: { provider: string }) => p.provider)).toEqual([
      "microsoft",
    ]);

    process.env.SOCIAL_LOGIN_MICROSOFT_ENABLED = "false";
    const off = await (
      await listar(
        new NextRequest(`${ORIGIN}/api/painel/conta/identidades`, {
          headers: new Browser().headers(),
        }),
      )
    ).json();
    expect(off.linkable).toEqual([]);
  });

  it("vincula com a senha: ticket do callback, confirmação com a sessão, aviso, trilha e login pelo Google", async () => {
    const user = await makeUser({ tag: "vinc" });
    loginAs(user.id);
    const b = new Browser();
    const sub = `${RUN}vinc`;
    const flow = await accountFlow(b, "google", googleClaims(sub), {
      finalidade: "vincular",
      password: PASSWORD,
    });
    expect(flow.location).toBe("/flow/configuracoes?social=vincular");
    // O callback não vincula nada sozinho.
    expect(await identitiesOf(user.id)).toHaveLength(0);

    const ok = await api(b, confirmar);
    expect(ok.status).toBe(200);
    const linked = await identitiesOf(user.id);
    expect(linked).toHaveLength(1);
    expect(linked[0]).toMatchObject({
      provider: "google",
      issuer: GOOGLE_ISS,
      subject: sub,
      emailAtLink: `${sub}@gmail.com`,
    });
    expect(lastEmail()).toContain("vinculado");
    expect(lastEmail()).not.toContain(sub);
    const audit = await prisma.userActivityEvent.findFirst({
      where: { userId: user.id, type: "IDENTITY_LINKED" },
    });
    expect(audit).toMatchObject({
      tenantId: clientTenantId,
      entity: "UserIdentity",
      entityId: linked[0]!.id,
    });

    // Replay da confirmação: nada novo.
    expect((await api(b, confirmar)).status).toBe(410);
    // Agora o login pelo Google vai para o ticket de login.
    loginAs(null);
    const { location } = await socialFlow("google", googleClaims(sub));
    expect(location.pathname).toBe("/login/social");
  });

  it("076.7: pedido feito em /cadastro/painel volta para lá; destino fora da lista cai no padrão", async () => {
    const user = await makeUser({ tag: "cadpainel" });
    loginAs(user.id);
    const flow = await accountFlow(
      new Browser(),
      "google",
      googleClaims(`${RUN}cadpainel`),
      {
        finalidade: "vincular",
        password: PASSWORD,
        returnTo: "/cadastro/painel",
      },
    );
    expect(flow.location).toBe("/cadastro/painel?social=vincular");
    const fora = await accountFlow(
      new Browser(),
      "google",
      googleClaims(`${RUN}cadpainel2`),
      {
        finalidade: "vincular",
        password: PASSWORD,
        returnTo: "//fora.example",
      },
    );
    expect(fora.location).toBe("/flow/configuracoes?social=vincular");
    expect(await identitiesOf(user.id)).toHaveLength(0);
  });

  it("senha errada, sem senha ou sem o código do 2FA: não sai para o provedor", async () => {
    const secret = authenticator.generateSecret();
    const user = await makeUser({ tag: "prova", totpSecret: secret });
    loginAs(user.id);
    const b = new Browser();
    for (const body of [
      { password: "errada-errada-errada" },
      {},
      { password: PASSWORD },
      { password: PASSWORD, code: "000000" },
    ]) {
      const res = await api(b, iniciarConta, {
        provider: "google",
        finalidade: "vincular",
        ...body,
      });
      expect(res.status).toBe(400);
      expect(b.jar.size).toBe(0);
    }
    const ok = await accountFlow(b, "google", googleClaims(`${RUN}prova`), {
      finalidade: "vincular",
      password: PASSWORD,
      code: authenticator.generate(secret),
    });
    expect(ok.location).toBe("/flow/configuracoes?social=vincular");
  });

  it("identidade de outra conta é recusada sem dizer de quem; a da própria conta avisa", async () => {
    const sub = `${RUN}dono`;
    await makeUser({
      tag: "dono",
      identities: [{ provider: "google", subject: sub }],
    });
    const other = await makeUser({ tag: "outro" });
    loginAs(other.id);
    const b = new Browser();
    const flow = await accountFlow(b, "google", googleClaims(sub), {
      finalidade: "vincular",
      password: PASSWORD,
    });
    expect(flow.location).toBe("/flow/configuracoes?social=indisponivel");
    expect(await identitiesOf(other.id)).toHaveLength(0);
    expect(
      await prisma.socialAuthTicket.count({ where: { userId: other.id } }),
    ).toBe(0);

    const self = await makeUser({
      tag: "self",
      identities: [{ provider: "microsoft", subject: `${RUN}self` }],
    });
    loginAs(self.id);
    // Microsoft já vinculada: o começo recusa vincular outra.
    expect(
      (
        await api(new Browser(), iniciarConta, {
          provider: "microsoft",
          finalidade: "vincular",
          password: PASSWORD,
        })
      ).status,
    ).toBe(409);
  });

  it("Master não vincula provedor", async () => {
    const master = await makeUser({ tag: "master", master: true });
    loginAs(master.id);
    const res = await api(new Browser(), iniciarConta, {
      provider: "google",
      finalidade: "vincular",
      password: PASSWORD,
    });
    expect(res.status).toBe(403);
  });

  it("sessão trocada no meio: o ticket de outro usuário não vincula a ninguém", async () => {
    const a = await makeUser({ tag: "sa" });
    const c = await makeUser({ tag: "sc" });
    loginAs(a.id);
    const b = new Browser();
    await accountFlow(b, "google", googleClaims(`${RUN}troca`), {
      finalidade: "vincular",
      password: PASSWORD,
    });
    loginAs(c.id);
    expect((await api(b, confirmar)).status).toBe(410);
    expect(await identitiesOf(a.id)).toHaveLength(0);
    expect(await identitiesOf(c.id)).toHaveLength(0);
  });

  it("duas confirmações ao mesmo tempo: um vínculo só", async () => {
    const user = await makeUser({ tag: "par" });
    loginAs(user.id);
    const b = new Browser();
    await accountFlow(b, "google", googleClaims(`${RUN}par`), {
      finalidade: "vincular",
      password: PASSWORD,
    });
    const results = await Promise.all(
      [1, 2, 3].map(() => api(b.clone(), confirmar)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 410, 410]);
    expect(await identitiesOf(user.id)).toHaveLength(1);
  });

  it("intenção de outro navegador, adulterada ou vencida nunca vira login nem vínculo", async () => {
    const sub = `${RUN}alvo`;
    await makeUser({
      tag: "alvo",
      identities: [{ provider: "google", subject: sub }],
    });
    const user = await makeUser({ tag: "intencao" });
    loginAs(user.id);

    // Intenção vencida (assinada certo, mas criada há 6 min).
    const b = new Browser();
    expect((await start(b, "google")).status).toBe(200);
    const binding = [...b.jar].find(([k]) => k.includes("lf_social_bind"))![1];
    const stale = signSocialAccountIntent(
      {
        v: 1,
        purpose: "link",
        userId: user.id,
        provider: "google",
        returnTo: "/flow/configuracoes",
        iat: Date.now() - 6 * 60 * 1000,
      },
      binding,
    )!;
    b.jar.set("lf_social_account", encodeURIComponent(stale));
    const authorize = await signinAt(b, "google");
    const location = await callback(b, "google", {
      code: approve(authorize, googleClaims(sub)),
      state: authorize.searchParams.get("state")!,
    });
    expect(pathOf(new URL(location, ORIGIN))).toBe(
      "/flow/configuracoes?social=expirado",
    );

    // Intenção válida levada a outro navegador (outro vínculo).
    const b1 = new Browser();
    await api(b1, iniciarConta, {
      provider: "google",
      finalidade: "vincular",
      password: PASSWORD,
    });
    const b2 = new Browser();
    expect((await start(b2, "google")).status).toBe(200);
    b2.jar.set("lf_social_account", b1.jar.get("lf_social_account")!);
    const auth2 = await signinAt(b2, "google");
    const loc2 = await callback(b2, "google", {
      code: approve(auth2, googleClaims(sub)),
      state: auth2.searchParams.get("state")!,
    });
    expect(pathOf(new URL(loc2, ORIGIN))).toBe(
      "/flow/configuracoes?social=expirado",
    );
    expect(
      await prisma.socialAuthTicket.count({ where: { subject: sub } }),
    ).toBe(0);
  });

  it("começar um login apaga a intenção de conta deste navegador", async () => {
    const user = await makeUser({ tag: "limpa" });
    loginAs(user.id);
    const b = new Browser();
    await api(b, iniciarConta, {
      provider: "google",
      finalidade: "vincular",
      password: PASSWORD,
    });
    expect(b.jar.has("lf_social_account")).toBe(true);
    await start(b, "google");
    expect(b.jar.has("lf_social_account")).toBe(false);
  });

  it("CSRF: pedido de outro site ou fora de JSON é recusado nas três rotas", async () => {
    const user = await makeUser({ tag: "csrf" });
    loginAs(user.id);
    for (const handler of [iniciarConta, confirmar, desvincular]) {
      for (const headers of [
        {
          "content-type": "application/json",
          origin: "https://atacante.example",
          "sec-fetch-site": "cross-site",
        },
        {
          "content-type": "text/plain",
          origin: ORIGIN,
          "sec-fetch-site": "same-origin",
        },
      ]) {
        const res = await api(
          new Browser(),
          handler,
          { provider: "google", finalidade: "vincular", password: PASSWORD },
          headers,
        );
        expect(res.status).toBe(403);
      }
    }
  });
});

describe("076.6 reautenticar, desvincular e 2FA sem senha", () => {
  it("conta só social: reautentica pelo Google e desliga o 2FA com o código; o ticket vale uma vez", async () => {
    const secret = authenticator.generateSecret();
    const sub = `${RUN}so`;
    const user = await makeUser({
      tag: "so",
      password: false,
      totpSecret: secret,
      backup: "ABCD-2345",
      identities: [{ provider: "google", subject: sub }],
    });
    loginAs(user.id);
    const b = new Browser();
    const disable = (code: string) => api(b, desligar2fa as Handler, { code });

    // Sem reautenticação: recusa, 2FA continua.
    expect((await disable(authenticator.generate(secret))).status).toBe(400);

    // Outra conta Google (não vinculada a esta) não reautentica.
    const wrong = await accountFlow(b, "google", googleClaims(`${RUN}nao`), {
      finalidade: "reautenticar",
    });
    expect(wrong.location).toBe("/flow/configuracoes?social=indisponivel");

    const flow = await accountFlow(b, "google", googleClaims(sub), {
      finalidade: "reautenticar",
    });
    expect(flow.location).toBe("/flow/configuracoes?social=reautenticado");
    // Outro navegador não usa o ticket deste.
    expect(
      (
        await api(new Browser(), desligar2fa as Handler, {
          code: authenticator.generate(secret),
        })
      ).status,
    ).toBe(400);
    // Código errado não gasta o ticket.
    expect((await disable("000000")).status).toBe(400);
    const usedTicket = b.jar.get("lf_social_ticket")!;
    expect((await disable("ABCD-2345")).status).toBe(200);
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.twoFactorEnabled).toBe(false);
    expect(lastEmail()).toContain("desativada");
    // Replay: o mesmo ticket (valor cru guardado, reapresentado mesmo depois
    // de a rota apagar o cookie) não prova de novo: 400 na prova, antes da
    // regra do último método, que daria 409.
    b.jar.set("lf_social_ticket", usedTicket);
    const [only] = await identitiesOf(user.id);
    expect((await api(b, desvincular, { identityId: only!.id })).status).toBe(
      400,
    );
    expect(
      await prisma.userActivityEvent.count({
        where: { userId: user.id, type: "TWO_FACTOR_DISABLED" },
      }),
    ).toBe(1);
  });

  it("último método: conta só social não remove o único acesso; com senha remove, avisa e o login some", async () => {
    const sub = `${RUN}ult`;
    const only = await makeUser({
      tag: "ult",
      password: false,
      identities: [{ provider: "google", subject: sub }],
    });
    loginAs(only.id);
    const b = new Browser();
    const back = await accountFlow(b, "google", googleClaims(sub), {
      finalidade: "reautenticar",
    });
    expect(back.location).toBe("/flow/configuracoes?social=codigo-enviado");
    const mailCode = lastReauthCode();
    expect(
      (vi.mocked(sendEmail).mock.calls.at(-1)?.[0] as { to: string }).to,
    ).toBe(only.email);
    const [identity] = await identitiesOf(only.id);
    const refused = await api(b, desvincular, {
      identityId: identity!.id,
      code: mailCode,
    });
    expect(refused.status).toBe(409);
    expect(await identitiesOf(only.id)).toHaveLength(1);

    const sub2 = `${RUN}com`;
    const withPassword = await makeUser({
      tag: "com",
      identities: [{ provider: "google", subject: sub2 }],
    });
    loginAs(withPassword.id);
    const [id2] = await identitiesOf(withPassword.id);
    // Identidade de outra conta: 404, nada removido.
    expect(
      (
        await api(new Browser(), desvincular, {
          identityId: identity!.id,
          password: PASSWORD,
        })
      ).status,
    ).toBe(404);
    expect(await identitiesOf(only.id)).toHaveLength(1);
    const ok = await api(new Browser(), desvincular, {
      identityId: id2!.id,
      password: PASSWORD,
    });
    expect(ok.status).toBe(200);
    expect(await identitiesOf(withPassword.id)).toHaveLength(0);
    expect(lastEmail()).toContain("desvinculado");
    expect(
      await prisma.userActivityEvent.count({
        where: { userId: withPassword.id, type: "IDENTITY_UNLINKED" },
      }),
    ).toBe(1);
    loginAs(null);
    const { location } = await socialFlow("google", googleClaims(sub2));
    expect(location.pathname + location.search).toBe("/login?social=sem-conta");
  });

  it("dois desvínculos ao mesmo tempo numa conta só social com Google e Microsoft: sobra um", async () => {
    const g = `${RUN}dg`;
    const m = `${RUN}dm`;
    const user = await makeUser({
      tag: "duplo",
      password: false,
      identities: [
        { provider: "google", subject: g },
        { provider: "microsoft", subject: m },
      ],
    });
    loginAs(user.id);
    const bg = new Browser();
    const bm = new Browser();
    await accountFlow(bg, "google", googleClaims(g), {
      finalidade: "reautenticar",
    });
    const codeG = lastReauthCode();
    await accountFlow(bm, "microsoft", msClaims(m), {
      finalidade: "reautenticar",
    });
    const codeM = lastReauthCode();
    const ids = await identitiesOf(user.id);
    const byProvider = Object.fromEntries(ids.map((i) => [i.provider, i.id]));
    const results = await Promise.all([
      api(bg, desvincular, { identityId: byProvider.google, code: codeG }),
      api(bm, desvincular, { identityId: byProvider.microsoft, code: codeM }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await identitiesOf(user.id)).toHaveLength(1);
  });
});

describe("076.6 a volta do provedor sozinha não prova login recente", () => {
  it("sem 2FA: o código vai ao e-mail da conta, preso ao ticket; sem ele, errado ou de outro ticket, não passa", async () => {
    const g = `${RUN}cg`;
    const m = `${RUN}cm`;
    const user = await makeUser({
      tag: "codigo",
      password: false,
      identities: [
        { provider: "google", subject: g },
        { provider: "microsoft", subject: m },
      ],
    });
    loginAs(user.id);
    const b = new Browser();
    vi.mocked(sendEmail).mockClear();
    const back = await accountFlow(b, "google", googleClaims(g), {
      finalidade: "reautenticar",
    });
    expect(back.location).toBe("/flow/configuracoes?social=codigo-enviado");
    expect(vi.mocked(sendEmail)).toHaveBeenCalledTimes(1);
    const mail = vi.mocked(sendEmail).mock.calls[0]![0] as {
      to: string;
      text: string;
      html: string;
    };
    expect(mail.to).toBe(user.email);
    // Sem link e sem dado do provedor no e-mail.
    expect(mail.html).not.toMatch(/href=/i);
    expect(mail.text).not.toContain(g);
    const code = lastReauthCode();
    const row = await prisma.socialAuthTicket.findFirstOrThrow({
      where: { userId: user.id, purpose: "reauth", usedAt: null },
    });
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.codeHash).not.toContain(code);
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(
      10 * 60 * 1000,
    );

    const view = await (
      await listar(
        new NextRequest(`${ORIGIN}/api/painel/conta/identidades`, {
          headers: b.headers(),
        }),
      )
    ).json();
    expect(view.reauthenticated).toBe(true);
    expect(view.reauthSecondFactor).toBe("email");

    const [google] = (await identitiesOf(user.id)).filter(
      (i) => i.provider === "google",
    );
    const unlink = (body: Record<string, unknown>) =>
      api(b, desvincular, { identityId: google!.id, ...body });
    // Só a volta do provedor: recusa.
    expect((await unlink({})).status).toBe(400);
    // Código errado: recusa e não gasta o ticket.
    expect(
      (await unlink({ code: code === "000000" ? "111111" : "000000" })).status,
    ).toBe(400);
    expect(await identitiesOf(user.id)).toHaveLength(2);
    // O código certo de OUTRO ticket (outro navegador) não vale aqui.
    const other = new Browser();
    await accountFlow(other, "google", googleClaims(g), {
      finalidade: "reautenticar",
    });
    const otherCode = lastReauthCode();
    if (otherCode !== code) {
      expect((await unlink({ code: otherCode })).status).toBe(400);
    }
    // O certo passa e o ticket some.
    expect((await unlink({ code })).status).toBe(200);
    expect(await identitiesOf(user.id)).toHaveLength(1);
    expect(
      await prisma.socialAuthTicket.count({
        where: { id: row.id, usedAt: { not: null } },
      }),
    ).toBe(1);
  });

  it("o código tem limite de tentativas: depois de 5 erros nem o certo passa", async () => {
    const g = `${RUN}lim`;
    const user = await makeUser({
      tag: "limite",
      password: false,
      identities: [
        { provider: "google", subject: g },
        { provider: "microsoft", subject: `${RUN}limm` },
      ],
    });
    loginAs(user.id);
    const b = new Browser();
    await accountFlow(b, "google", googleClaims(g), {
      finalidade: "reautenticar",
    });
    const code = lastReauthCode();
    const wrong = code === "000000" ? "111111" : "000000";
    const [google] = (await identitiesOf(user.id)).filter(
      (i) => i.provider === "google",
    );
    for (let i = 0; i < 5; i++) {
      await api(b, desvincular, { identityId: google!.id, code: wrong });
    }
    await prisma.rateLimitBucket.deleteMany({
      where: { key: `social-account-proof:${user.id}` },
    });
    expect(
      (await api(b, desvincular, { identityId: google!.id, code })).status,
    ).toBe(400);
    expect(await identitiesOf(user.id)).toHaveLength(2);
  });

  it("com 2FA: nenhum código vai ao e-mail; vale o do autenticador", async () => {
    const secret = authenticator.generateSecret();
    const g = `${RUN}tf`;
    const user = await makeUser({
      tag: "comtf",
      password: false,
      totpSecret: secret,
      identities: [{ provider: "google", subject: g }],
    });
    loginAs(user.id);
    const b = new Browser();
    vi.mocked(sendEmail).mockClear();
    const back = await accountFlow(b, "google", googleClaims(g), {
      finalidade: "reautenticar",
    });
    expect(back.location).toBe("/flow/configuracoes?social=reautenticado");
    expect(vi.mocked(sendEmail)).not.toHaveBeenCalled();
    const row = await prisma.socialAuthTicket.findFirstOrThrow({
      where: { userId: user.id, purpose: "reauth", usedAt: null },
    });
    expect(row.codeHash).toBeNull();
  });
});

describe("076.6 desvincular na camada: trava no usuário", () => {
  it("várias contas, duas remoções simultâneas em cada: nenhuma fica sem acesso", async () => {
    const users = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        makeUser({
          tag: `trava${i}`,
          password: false,
          identities: [
            { provider: "google", subject: `${RUN}tg${i}` },
            { provider: "microsoft", subject: `${RUN}tm${i}` },
          ],
        }),
      ),
    );
    const pairs = await Promise.all(users.map((u) => identitiesOf(u.id)));
    const results = await Promise.all(
      users.flatMap((u, i) =>
        pairs[i]!.map((identity) =>
          unlinkSocialIdentity({ userId: u.id, identityId: identity.id }),
        ),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(users.length);
    for (const u of users) {
      expect(await identitiesOf(u.id)).toHaveLength(1);
    }
  });
});

describe("076.6 primeira senha e registro do teste", () => {
  it("redefinir a senha de conta só social liga hasPassword e avisa 'senha definida'", async () => {
    const user = await makeUser({
      tag: "senha",
      password: false,
      identities: [{ provider: "google", subject: `${RUN}senha` }],
    });
    expect(canLoginWithPassword(user)).toBe(false);
    const token = await createResetToken(user.id);
    const res = await redefinir(
      new NextRequest(`${ORIGIN}/api/auth/redefinir`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password: "nova-senha-longa-1" }),
      }),
    );
    expect(res.status).toBe(200);
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.hasPassword).toBe(true);
    expect(await bcrypt.compare("nova-senha-longa-1", after.password!)).toBe(
      true,
    );
    expect(canLoginWithPassword(after)).toBe(true);
    expect(lastEmail()).toContain("Uma senha foi definida");
    expect(
      await prisma.userActivityEvent.count({
        where: { userId: user.id, type: "PASSWORD_SET" },
      }),
    ).toBe(1);
  });

  it("conta sem escritório: a trilha não cai no tenant da agência", async () => {
    const user = await makeUser({
      tag: "semtenant",
      password: false,
      noTenant: true,
      identities: [
        { provider: "google", subject: `${RUN}stg` },
        { provider: "microsoft", subject: `${RUN}stm` },
      ],
    });
    // Primeira senha pelo e-mail.
    const token = await createResetToken(user.id);
    expect(
      (
        await redefinir(
          new NextRequest(`${ORIGIN}/api/auth/redefinir`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ token, password: "nova-senha-longa-1" }),
          }),
        )
      ).status,
    ).toBe(200);
    // Desvincula com a senha nova, numa sessão sem tenant.
    session.current = { user: { id: user.id, role: "admin" } };
    const [google] = (await identitiesOf(user.id)).filter(
      (i) => i.provider === "google",
    );
    expect(
      (
        await api(new Browser(), desvincular, {
          identityId: google!.id,
          password: "nova-senha-longa-1",
        })
      ).status,
    ).toBe(200);
    expect(
      await prisma.userActivityEvent.findMany({
        where: { userId: user.id },
        select: { type: true, tenantId: true, module: true },
      }),
    ).toEqual([]);
    const events = await prisma.accountSecurityEvent.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "asc" },
    });
    expect(events.map((e) => [e.type, e.entity])).toEqual([
      ["PASSWORD_SET", "User"],
      ["IDENTITY_UNLINKED", "UserIdentity"],
    ]);
    expect(events[1]!.entityId).toBe(google!.id);
    // Só tipo, entidade e data: nada do provedor nem e-mail.
    expect(JSON.stringify(events)).not.toContain("@");
    expect(JSON.stringify(events)).not.toContain(`${RUN}stg`);
  });

  describe("identidade vinculada depois do teste", () => {
    let productId = "";
    let offerVersionId = "";
    let restore: (() => Promise<void>) | null = null;
    const orgIds: string[] = [];

    beforeAll(async () => {
      restore = await enableTrialClaimsForTests(prisma);
      const product = await prisma.saasProduct.create({
        data: { key: `${RUN}-produto`, name: `${RUN} produto` },
      });
      productId = product.id;
      const ov = await prisma.saasOfferVersion.create({
        data: {
          productId,
          versionNumber: 1,
          limitsApproved: true,
          snapshot: {},
        },
      });
      offerVersionId = ov.id;
    });
    afterAll(async () => {
      // `SaasPromotionGrant` é imutável fora da manutenção (trigger).
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('saas.maintenance', 'on', true)`;
        await tx.saasTrialClaim.deleteMany({ where: { productId } });
        await tx.saasPromotionGrant.deleteMany({ where: { productId } });
        await tx.saasOrganizationProduct.deleteMany({ where: { productId } });
        await tx.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
        await tx.saasOfferVersion.deleteMany({ where: { productId } });
        await tx.saasProduct.deleteMany({ where: { id: productId } });
      });
      await restore?.();
    });

    async function ownerWithGrant(tag: string, grantedAt: Date) {
      const tenant = await prisma.tenant.create({
        data: { slug: `${RUN}-${tag}`, name: `Org ${tag}` },
      });
      tenantIds.push(tenant.id);
      const user = await makeUser({
        tag,
        tenantId: tenant.id,
        tenantRole: "owner",
      });
      const org = await prisma.saasOrganization.create({
        data: { name: `${RUN} ${tag}`, tenantId: tenant.id },
      });
      orgIds.push(org.id);
      await prisma.saasOrganizationProduct.create({
        data: { organizationId: org.id, productId, offerVersionId },
      });
      await prisma.saasPromotionGrant.create({
        data: {
          organizationId: org.id,
          productId,
          offerVersionId,
          startsAt: grantedAt,
          endsAt: new Date(grantedAt.getTime() + 7 * 86_400_000),
          createdAt: grantedAt,
        },
      });
      return user;
    }

    it("grava o registro da identidade nova com a data e o vencimento da concessão original", async () => {
      const grantedAt = new Date(Date.now() - 90 * 86_400_000);
      const user = await ownerWithGrant("teste", grantedAt);
      loginAs(user.id);
      const b = new Browser();
      const sub = `${RUN}teste`;
      await accountFlow(b, "google", googleClaims(sub), {
        finalidade: "vincular",
        password: PASSWORD,
      });
      expect((await api(b, confirmar)).status).toBe(200);
      const claim = providerTrialClaim(
        {
          current: { version: 1, secret: TEST_TRIAL_CLAIM_SECRET },
          previous: null,
        },
        GOOGLE_ISS,
        sub,
      )!;
      const row = await prisma.saasTrialClaim.findFirst({
        where: { productId, kind: "provider", digest: claim.write.digest },
      });
      expect(row?.createdAt.getTime()).toBe(grantedAt.getTime());
      expect(row?.expiresAt.getTime()).toBe(
        trialClaimExpiresAt(grantedAt).getTime(),
      );
    });

    it("sem o segredo do registro, a conta com teste não vincula (falha fechada)", async () => {
      const user = await ownerWithGrant(
        "semsegredo",
        new Date(Date.now() - 86_400_000),
      );
      loginAs(user.id);
      const b = new Browser();
      await accountFlow(b, "google", googleClaims(`${RUN}semsegredo`), {
        finalidade: "vincular",
        password: PASSWORD,
      });
      const saved = process.env.TRIAL_CLAIM_HMAC_SECRET;
      delete process.env.TRIAL_CLAIM_HMAC_SECRET;
      try {
        expect((await api(b, confirmar)).status).toBe(503);
      } finally {
        process.env.TRIAL_CLAIM_HMAC_SECRET = saved;
      }
      expect(await identitiesOf(user.id)).toHaveLength(0);
    });
  });
});
