/**
 * Cadastro público. Banco `_test` / `_ci`. Não envia SMTP real.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Front_End/src/app/api/auth/cadastro/route.integration.test.ts --maxWorkers=1
 */

import { randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { generateReferralCode } from "@backend/lib/saas-referral/code";
import { currentSignupRelease } from "@backend/lib/saas-catalog/release";
import {
  ADULT_DECLARATION_VERSION,
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "@backend/lib/saas-signup/terms";
import { requireTestDatabaseUrl } from "../../../../../../test/guard-database";
import { POST } from "./route";

requireTestDatabaseUrl();

const ids: string[] = [];
const referralCodeIds: string[] = [];

// Feature-049: maioridade declarada (nascida em 1990, sempre 18+).
const maioridade = {
  birthDate: "1990-05-07",
  adultDeclaration: true,
  adultDeclarationVersion: ADULT_DECLARATION_VERSION,
};

const aceite = {
  acceptTerms: true,
  termsVersion: SIGNUP_TERMS_VERSION,
  privacyVersion: SIGNUP_PRIVACY_VERSION,
  ...maioridade,
};

/** Data de quem faz 18 anos daqui a `days` dias (fuso de São Paulo). */
function birthDateTurning18In(days: number): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const [y, m, day] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
  })
    .format(d)
    .split("-");
  return `${Number(y) - 18}-${m}-${day}`;
}

const contact = {
  fullName: "Maria da Silva",
  personType: "PF",
  cpfCnpj: "529.982.247-25",
  phone: "(51) 99999-0000",
  zipCode: "90010-000",
  streetName: "Rua das Flores",
  streetNumber: "100",
  neighborhood: "Centro",
  city: "Porto Alegre",
  state: "RS",
};

function post(body: unknown, ip: string, cookie?: string) {
  return POST(
    new NextRequest("http://localhost/api/auth/cadastro", {
      method: "POST",
      headers: {
        "x-real-ip": ip,
        "x-forwarded-for": "198.51.100.99",
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

const previousAuthSecret = process.env.AUTH_SECRET;
const previousTrustedProxy = process.env.TRUSTED_PROXY;

function enable() {
  // Bug-029: o CI não tem AUTH_SECRET; sem ele o cookie assinado de cadastro
  // pendente (033.C1) não nasce. O teste fixa um segredo fictício.
  process.env.AUTH_SECRET = "segredo-de-teste-nao-real";
  process.env.SAAS_PUBLIC_SIGNUP = "1";
  process.env.TURNSTILE_SECRET_KEY = "segredo-de-teste";
  process.env.TRUSTED_PROXY = "cloudflare";
  process.env.NEXT_PUBLIC_BASE_URL = "https://leadforgedigital.com.br";
}

// Os contadores de tentativa por IP vivem no banco por 15 min: rodar a suíte
// de novo nesse prazo estourava o limite (429) nos IPs de teste
// (203.0.113.0/24 e 198.51.100.0/24, faixas de documentação). Cada execução
// começa zerada.
beforeAll(async () => {
  await prisma.rateLimitBucket.deleteMany({
    where: {
      OR: [
        { key: { startsWith: "signup-ip:203.0.113." } },
        { key: { startsWith: "signup-ip:198.51.100." } },
        // Sem proxy confiável o IP vira "direct"/"untrusted" (uma chave só).
        { key: { in: ["signup-ip:direct", "signup-ip:untrusted"] } },
      ],
    },
  });
});

afterEach(async () => {
  if (previousAuthSecret === undefined) delete process.env.AUTH_SECRET;
  else process.env.AUTH_SECRET = previousAuthSecret;
  delete process.env.SAAS_PUBLIC_SIGNUP;
  delete process.env.TURNSTILE_SECRET_KEY;
  // SEC-009: volta ao contrato do setup, não some (vazaria para outro arquivo).
  if (previousTrustedProxy === undefined) delete process.env.TRUSTED_PROXY;
  else process.env.TRUSTED_PROXY = previousTrustedProxy;
  delete process.env.NEXT_PUBLIC_BASE_URL;
  vi.mocked(sendEmail).mockClear();
  if (ids.length === 0) return;
  await prisma.emailVerificationToken.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.saasSignupDraft.deleteMany({ where: { userId: { in: ids } } });
  await prisma.saasReferralAttribution.deleteMany({
    where: { referredUserId: { in: ids } },
  });
  await prisma.user.deleteMany({ where: { id: { in: ids.splice(0) } } });
  if (referralCodeIds.length) {
    await prisma.saasReferralCode.deleteMany({
      where: { id: { in: referralCodeIds.splice(0) } },
    });
  }
});

describe("POST /api/auth/cadastro", () => {
  it("flag desligada responde 404 e não grava", async () => {
    delete process.env.SAAS_PUBLIC_SIGNUP;
    const email = `${randomUUID()}@cadastro.test`;
    const res = await post(
      {
        organizationName: "Oficina",
        contact,
        ...aceite,
        email,
        password: "senha-longa",
      },
      "203.0.113.10",
    );
    expect(res.status).toBe(404);
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
  });

  it("sem Turnstile recusa e não grava", async () => {
    process.env.SAAS_PUBLIC_SIGNUP = "1";
    delete process.env.TURNSTILE_SECRET_KEY;
    const email = `${randomUUID()}@cadastro.test`;
    const res = await post(
      {
        organizationName: "Oficina",
        contact,
        ...aceite,
        email,
        password: "senha-longa",
      },
      "203.0.113.11",
    );
    expect(res.status).toBe(403);
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
  });

  it("sem o aceite dos Termos recusa e não grava (033.C3)", async () => {
    enable();
    const email = `${randomUUID()}@cadastro.test`;
    const semAceite = {
      termsVersion: aceite.termsVersion,
      privacyVersion: aceite.privacyVersion,
    };
    const res = await post(
      {
        organizationName: "Oficina",
        contact,
        email,
        password: "senha-longa",
        ...semAceite,
      },
      "203.0.113.13",
    );
    expect(res.status).toBe(400);
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
  });

  it("menor de 18 (inclusive quem faz 18 em 2 dias) recusa e não grava nada (Feature-049)", async () => {
    enable();
    for (const [i, birthDate] of [
      birthDateTurning18In(2),
      "2015-01-01",
      "2999-01-01",
      "2001-02-29",
      "07/05/1990",
    ].entries()) {
      const email = `${randomUUID()}@cadastro.test`;
      const res = await post(
        {
          organizationName: "Oficina",
          contact,
          email,
          password: "senha-longa",
          ...aceite,
          birthDate,
        },
        `203.0.113.${40 + i}`,
      );
      expect(res.status).toBe(400);
      expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
    }
    const minor = await post(
      {
        organizationName: "Oficina",
        contact,
        email: `${randomUUID()}@cadastro.test`,
        password: "senha-longa",
        ...aceite,
        birthDate: "2015-01-01",
      },
      "203.0.113.50",
    );
    expect(await minor.json()).toEqual({
      error:
        "Este aplicativo é destinado exclusivamente a pessoas com 18 anos ou mais. Não é possível concluir seu cadastro.",
    });
  });

  it("sem a declaração de maioridade, ou com versão antiga, recusa e não grava (Feature-049)", async () => {
    enable();
    for (const [i, patch] of [
      { adultDeclaration: false },
      { adultDeclarationVersion: "2020-01" },
      { birthDate: undefined },
    ].entries()) {
      const email = `${randomUUID()}@cadastro.test`;
      const res = await post(
        {
          organizationName: "Oficina",
          contact,
          email,
          password: "senha-longa",
          ...aceite,
          ...patch,
        },
        `203.0.113.${60 + i}`,
      );
      expect(res.status).toBe(400);
      expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
    }
  });

  it("recusa organizationId e não grava", async () => {
    enable();
    const email = `${randomUUID()}@cadastro.test`;
    const res = await post(
      {
        organizationName: "Oficina",
        contact,
        ...aceite,
        email,
        password: "senha-longa",
        organizationId: "org-cliente",
      },
      "203.0.113.12",
    );
    expect(res.status).toBe(400);
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
  });

  it("cria conta pendente, sem organização, e o segundo submit não duplica", async () => {
    enable();
    const email = `${randomUUID()}@cadastro.test`;
    const invoices = await prisma.invoice.count();
    const payments = await prisma.payment.count();
    const tenants = await prisma.tenant.count();
    const orgs = await prisma.saasOrganization.count();
    const ip = "203.0.113.20";
    const body = {
      organizationName: "Oficina Norte",
      contact,
      ...aceite,
      email,
      password: "senha-longa",
    };
    const first = await post(body, ip);
    const second = await post(body, ip);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true });
    expect(await second.json()).toEqual({ ok: true });
    // 033.C1: código/link emitido → cookie httpOnly de cadastro pendente.
    const setCookie = first.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("lf_pending_verify=");
    expect(setCookie.toLowerCase()).toContain("httponly");

    const users = await prisma.user.findMany({ where: { email } });
    expect(users).toHaveLength(1);
    const user = users[0];
    ids.push(user.id);
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.role).toBe("colaborador");
    expect(user.isMasterAdmin).toBe(false);
    expect(user.spaces).toEqual([]);
    expect(await bcrypt.compare("senha-longa", user.password ?? "")).toBe(true);
    expect(
      await prisma.tenantMembership.count({ where: { userId: user.id } }),
    ).toBe(0);
    const draft = await prisma.saasSignupDraft.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(draft.productKey).toBe("leadforge_flow");
    expect(draft).toMatchObject({
      // Feature-076.7: origem no funil.
      signupVia: "password",
      contactName: "Maria da Silva",
      personType: "PF",
      cpfCnpj: "52998224725",
      phone: "51999990000",
      zipCode: "90010000",
      state: "RS",
    });
    expect(draft.organizationName).toBe("Oficina Norte");
    // 033.C3: aceite registrado com versões e IP truncado (nunca o IP inteiro).
    const aceiteGravado = await prisma.signupTermsAcceptance.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(aceiteGravado).toMatchObject({
      termsVersion: SIGNUP_TERMS_VERSION,
      privacyVersion: SIGNUP_PRIVACY_VERSION,
      adultDeclarationVersion: ADULT_DECLARATION_VERSION,
      ipTruncated: "203.0.113.0",
    });
    // Feature-049: data de nascimento e declaração gravadas com a conta.
    expect(user.birthDate?.toISOString()).toBe("1990-05-07T00:00:00.000Z");
    expect(user.adultDeclaredAt).toBeInstanceOf(Date);
    expect(user.adultDeclarationVersion).toBe(ADULT_DECLARATION_VERSION);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    const html = String(vi.mocked(sendEmail).mock.calls[0]?.[0].html ?? "");
    expect(html).toContain(
      "https://leadforgedigital.com.br/verificar-email?token=",
    );
    expect(html).not.toContain("http://localhost");
    expect(await prisma.saasOrganization.count()).toBe(orgs);
    expect(await prisma.invoice.count()).toBe(invoices);
    expect(await prisma.payment.count()).toBe(payments);
    expect(await prisma.tenant.count()).toBe(tenants);
  });

  it("não reescreve conta da agência e responde o mesmo corpo", async () => {
    enable();
    const email = `${randomUUID()}@cadastro.test`;
    const hash = await bcrypt.hash("senha-agencia-123", 12);
    const user = await prisma.user.create({
      data: {
        email,
        password: hash,
        name: "Agência",
        role: "admin",
        emailVerifiedAt: new Date(),
      },
    });
    ids.push(user.id);
    const res = await post(
      {
        organizationName: "Invasão",
        contact,
        ...aceite,
        email,
        password: "outra-senha-123",
      },
      "203.0.113.30",
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    // 033.C1: e-mail já verificado não ganha cookie (resposta igual no corpo).
    expect(res.headers.get("set-cookie") ?? "").not.toContain(
      "lf_pending_verify",
    );
    const depois = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(depois.password).toBe(hash);
    expect(depois.role).toBe("admin");
    expect(depois.emailVerifiedAt).not.toBeNull();
    expect(
      await prisma.saasSignupDraft.findUnique({ where: { userId: user.id } }),
    ).toBeNull();
    // 033.C2: sem código; só o aviso "você já tem conta", ao dono do endereço.
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sent = vi.mocked(sendEmail).mock.calls[0]?.[0];
    expect(sent?.to).toBe(email);
    expect(sent?.subject).toContain("Você já tem conta");
    expect(String(sent?.text)).not.toMatch(/\d{6}/);
    expect(
      await prisma.emailVerificationCode.count({ where: { userId: user.id } }),
    ).toBe(0);
  });

  it("a sexta chamada do mesmo IP responde 429 sem dizer se a conta existe", async () => {
    enable();
    const ip = `198.51.100.${(randomUUID().charCodeAt(0) % 200) + 20}`;
    for (let i = 0; i < 5; i++) {
      const email = `${randomUUID()}@cadastro.test`;
      const res = await post(
        {
          organizationName: "Oficina",
          email,
          password: "senha-longa",
          contact,
          ...aceite,
        },
        ip,
      );
      expect(res.status).toBe(200);
      const created = await prisma.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (created) ids.push(created.id);
    }
    const blocked = await post(
      {
        organizationName: "Oficina",
        contact,
        ...aceite,
        email: `${randomUUID()}@cadastro.test`,
        password: "senha-longa",
      },
      ip,
    );
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({
      error: "Muitas tentativas. Tente novamente mais tarde.",
    });
    const bucket = await prisma.rateLimitBucket.findUnique({
      where: { key: `signup-ip:${ip}` },
    });
    expect(bucket?.count).toBeGreaterThanOrEqual(5);
  });

  it("produto inválido responde 400 e não grava (nunca cai no Flow)", async () => {
    enable();
    const email = `${randomUUID()}@cadastro.test`;
    const res = await post(
      {
        organizationName: "Oficina",
        contact,
        ...aceite,
        email,
        password: "senha-longa",
        produto: "tenants",
      },
      "203.0.113.30",
    );
    expect(res.status).toBe(400);
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
  });

  it("legispro sem versão liberada responde 409 e não cria usuário nem rascunho", async () => {
    // Pré-condição: este banco não tem liberação vigente do Legispro.
    expect(await currentSignupRelease(prisma, "erp_juridico")).toBeNull();
    enable();
    const email = `${randomUUID()}@cadastro.test`;
    const res = await post(
      {
        organizationName: "Escritório",
        contact,
        ...aceite,
        email,
        password: "senha-longa",
        produto: "legispro",
      },
      "203.0.113.31",
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(
      "Ainda não há uma versão publicada para criar a organização. Nada foi concedido.",
    );
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  // Feature-038.1: a indicação chega pelo cookie de 30 dias do `/assinar`.
  it("sem ref no corpo, o cookie lf_ref vira atribuição; o ref do corpo vale mais", async () => {
    enable();
    const mkCode = async (code: string) => {
      const row = await prisma.saasReferralCode.create({
        data: {
          code,
          kind: "AFFILIATE",
          affiliateName: "Afiliado Teste",
          affiliateEmail: `${randomUUID()}@afiliado.test`,
          commissionBps: 1000,
        },
      });
      referralCodeIds.push(row.id);
      return row;
    };
    const fromCookie = await mkCode(generateReferralCode());
    const fromBody = await mkCode(generateReferralCode());
    const base = {
      organizationName: "Oficina Sul",
      contact,
      ...aceite,
      password: "senha-longa",
    };

    const e1 = `${randomUUID()}@cadastro.test`;
    expect(
      (
        await post(
          { ...base, email: e1 },
          "203.0.113.31",
          `lf_ref=${fromCookie.code}`,
        )
      ).status,
    ).toBe(200);
    const u1 = await prisma.user.findFirstOrThrow({ where: { email: e1 } });
    ids.push(u1.id);
    expect(
      await prisma.saasReferralAttribution.findUniqueOrThrow({
        where: { referredUserId: u1.id },
      }),
    ).toMatchObject({
      codeId: fromCookie.id,
      status: "PENDING",
      productKey: "leadforge_flow",
    });

    const e2 = `${randomUUID()}@cadastro.test`;
    expect(
      (
        await post(
          { ...base, email: e2, ref: fromBody.code },
          "203.0.113.32",
          `lf_ref=${fromCookie.code}`,
        )
      ).status,
    ).toBe(200);
    const u2 = await prisma.user.findFirstOrThrow({ where: { email: e2 } });
    ids.push(u2.id);
    expect(
      (
        await prisma.saasReferralAttribution.findUniqueOrThrow({
          where: { referredUserId: u2.id },
        })
      ).codeId,
    ).toBe(fromBody.id);

    // Cookie com lixo é ignorado: o cadastro segue sem atribuição.
    const e3 = `${randomUUID()}@cadastro.test`;
    expect(
      (await post({ ...base, email: e3 }, "203.0.113.33", "lf_ref=lixo!!"))
        .status,
    ).toBe(200);
    const u3 = await prisma.user.findFirstOrThrow({ where: { email: e3 } });
    ids.push(u3.id);
    expect(
      await prisma.saasReferralAttribution.count({
        where: { referredUserId: u3.id },
      }),
    ).toBe(0);
  });
});
