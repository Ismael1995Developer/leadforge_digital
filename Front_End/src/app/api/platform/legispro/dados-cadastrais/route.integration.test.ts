/**
 * Feature-077 no banco real: dados cadastrais do titular do teste criado pelo
 * Google. A rota de máquina do LegisPro e a rota do checkout gravam no mesmo
 * rascunho, criam o cliente do CRM da agência e destravam o pagamento; o
 * cadastro com senha segue sem trava.
 */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import "../../../../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../../../../test/guard-database";

requireTestDatabaseUrl();

const orgBySlug = new Map<string, string>();
const session = { id: "" };

vi.mock("@backend/lib/saas-legispro-bridge/platform-auth", () => ({
  platformSecretValid: () => true,
}));
vi.mock("@backend/lib/saas-legispro-bridge/organization", () => ({
  legisproOrganizationForSlug: async (_db: unknown, slug: string | null) =>
    (slug && orgBySlug.get(slug)) || null,
}));
vi.mock("@backend/lib/rate-limit-store", () => ({
  consumeSharedRateLimit: async () => ({ ok: true }),
}));
vi.mock("@backend/lib/auth-guard", () => ({
  requireSessionAuth: async () => ({ id: session.id, via: "session" }),
}));

import { prisma } from "@backend/lib/prisma";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import { loadCheckoutState } from "@backend/lib/saas-checkout/state";
import { RegistrationDataPendingError } from "@backend/lib/saas-signup/registration-data";
import { assertRegistrationDataComplete } from "@backend/lib/saas-signup/registration-data-repository";
import { GET, PUT } from "./route";
import { PUT as checkoutPut } from "../../../saas/assinaturas/dados-cadastrais/route";

const RUN = `lf077${Date.now()}`;
const tenantIds: string[] = [];
const orgIds: string[] = [];
const userIds: string[] = [];
const emails: string[] = [];

/** CPF gerado (nunca fixo), com dígitos verificadores válidos. */
function randomCpf(): string {
  const base = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  const dv = (digits: number[]) => {
    const sum = digits.reduce(
      (acc, d, i) => acc + d * (digits.length + 1 - i),
      0,
    );
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = dv(base);
  return [...base, d1, dv([...base, d1])].join("");
}

async function office(opts: {
  via: "google" | "password";
  birthDate?: Date | null;
  owner?: boolean;
}) {
  const slug = `org-${RUN}-${randomUUID().slice(0, 6)}`;
  const tenantId = `${RUN}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, name: tenantId },
  });
  tenantIds.push(tenantId);
  const org = await prisma.saasOrganization.create({
    data: { name: "Meu escritório", tenantId },
  });
  orgIds.push(org.id);
  orgBySlug.set(slug, org.id);
  const email = `${randomUUID()}@${RUN}.test`;
  emails.push(email);
  const user = await prisma.user.create({
    data: {
      email,
      password: opts.via === "password" ? "x" : null,
      hasPassword: opts.via === "password",
      name: "Maria Google Exemplo",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [],
      birthDate: opts.birthDate ?? null,
      signupDraft: {
        create: {
          organizationName: "Meu escritório",
          productKey: "erp_juridico",
          intent: "trial",
          signupVia: opts.via,
        },
      },
    },
  });
  userIds.push(user.id);
  if (opts.owner !== false) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: user.id, role: "owner", active: true },
    });
  }
  return { slug, userId: user.id, email, organizationId: org.id };
}

const url = (slug: string) =>
  `http://lf.test/api/platform/legispro/dados-cadastrais?tenantSlug=${slug}`;
const get = (slug: string) => GET(new NextRequest(url(slug)));
const put = (slug: string, body: unknown) =>
  PUT(
    new NextRequest(url(slug), { method: "PUT", body: JSON.stringify(body) }),
  );

function fullBody(cpf: string) {
  return {
    contactName: "Maria Google Exemplo",
    personType: "PF",
    cpfCnpj: cpf,
    phone: "(11) 99999-0000",
    birthDate: "1990-05-20",
    zipCode: "01001-000",
    streetName: "Praça Exemplo",
    streetNumber: "100",
    complement: "Sala 2",
    neighborhood: "Centro",
    city: "São Paulo",
    state: "SP",
  };
}

beforeAll(async () => {
  // O CRM da agência mora no tenant `leadforge`; no banco de teste vazio ele
  // pode não existir ainda.
  await prisma.tenant.upsert({
    where: { id: AGENCY_CRM_TENANT_ID },
    update: {},
    create: {
      id: AGENCY_CRM_TENANT_ID,
      slug: AGENCY_CRM_TENANT_ID,
      name: "LeadForge",
    },
  });
});

beforeEach(() => {
  orgBySlug.clear();
});

afterAll(async () => {
  await prisma.client.deleteMany({
    where: {
      tenantId: AGENCY_CRM_TENANT_ID,
      email: { in: emails },
    },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("rota de máquina dos dados cadastrais (Feature-077)", () => {
  it("Google: GET mostra o que falta e sugere o nome do Google", async () => {
    const o = await office({ via: "google" });
    const res = await get(o.slug);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.signupVia).toBe("google");
    expect(body.intent).toBe("trial");
    expect(body.profileComplete).toBe(false);
    expect(body.missingFields).toContain("cpfCnpj");
    expect(body.missingFields).toContain("birthDate");
    expect(body.values.contactName).toBeNull();
    expect(body.suggestions.contactName).toBe("Maria Google Exemplo");
    await expect(
      assertRegistrationDataComplete(prisma, o.userId),
    ).rejects.toBeInstanceOf(RegistrationDataPendingError);
  });

  it("PUT inválido = 400 com os campos e nada gravado", async () => {
    const o = await office({ via: "google" });
    const res = await put(o.slug, {
      ...fullBody("11111111111"),
      contactName: "Maria",
      birthDate: "2015-01-01",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.fieldErrors.cpfCnpj).toBeTruthy();
    expect(body.fieldErrors.contactName).toBeTruthy();
    expect(body.fieldErrors.birthDate).toMatch(/18 anos/);
    const draft = await prisma.saasSignupDraft.findUnique({
      where: { userId: o.userId },
    });
    expect(draft?.cpfCnpj).toBeNull();
    expect(
      (await prisma.user.findUnique({ where: { id: o.userId } }))?.birthDate,
    ).toBeNull();
  });

  it("PUT válido grava, cria o cliente do CRM, mascara o CPF e destrava o pagamento", async () => {
    const o = await office({ via: "google" });
    const cpf = randomCpf();
    const res = await put(o.slug, fullBody(cpf));
    expect(res.status).toBe(200);
    const view = await res.json();
    expect(view.profileComplete).toBe(true);
    expect(view.missingFields).toEqual([]);
    expect(view.values.cpfCnpj).not.toContain(cpf.slice(0, 6));
    expect(view.values.cpfCnpj).toContain(cpf.slice(9));
    expect(view.values.birthDate).toBe("1990-05-20");

    const draft = await prisma.saasSignupDraft.findUnique({
      where: { userId: o.userId },
    });
    expect(draft).toMatchObject({
      contactName: "Maria Google Exemplo",
      cpfCnpj: cpf,
      phone: "11999990000",
      zipCode: "01001000",
      state: "SP",
    });
    const client = await prisma.client.findFirst({
      where: {
        tenantId: AGENCY_CRM_TENANT_ID,
        space: AGENCY_CRM_SPACE,
        email: o.email,
        deletedAt: null,
      },
    });
    expect(client).toMatchObject({
      contactName: "Maria Google Exemplo",
      cpfCnpj: cpf,
    });

    await expect(
      assertRegistrationDataComplete(prisma, o.userId),
    ).resolves.toBeUndefined();
    // Quem preencheu no LegisPro chega ao checkout sem nada a preencher.
    // Sem provisão no banco de teste o estado é `needs_org`; o campo é o mesmo.
    const state = await loadCheckoutState(o.userId);
    expect(["ready", "needs_org"]).toContain(state.kind);
    if (state.kind === "ready" || state.kind === "needs_org") {
      expect(state.registration.required).toBe(true);
      expect(state.registration.missingFields).toEqual([]);
      expect(state.contact?.documentMasked).toBe(view.values.cpfCnpj);
    }
    const again = await (await get(o.slug)).json();
    expect(again.profileComplete).toBe(true);
  });

  it("CPF já gravado fica quando o campo vem em branco; a data nunca é trocada", async () => {
    const o = await office({
      via: "google",
      birthDate: new Date("1985-03-10T00:00:00Z"),
    });
    const cpf = randomCpf();
    const first = fullBody(cpf);
    expect((await put(o.slug, first)).status).toBe(200);
    const res = await put(o.slug, {
      ...first,
      cpfCnpj: undefined,
      birthDate: "2000-01-01",
      phone: "11988887777",
    });
    expect(res.status).toBe(200);
    const user = await prisma.user.findUnique({
      where: { id: o.userId },
      include: { signupDraft: true },
    });
    expect(user?.signupDraft?.cpfCnpj).toBe(cpf);
    expect(user?.signupDraft?.phone).toBe("11988887777");
    expect(user?.birthDate?.toISOString().slice(0, 10)).toBe("1985-03-10");
  });

  it("escritório sem titular ativo = 409, sem gravar", async () => {
    const o = await office({ via: "google", owner: false });
    expect((await get(o.slug)).status).toBe(409);
    expect((await put(o.slug, fullBody(randomCpf()))).status).toBe(409);
  });

  it("organização desconhecida = 404", async () => {
    expect((await get("org-inexistente")).status).toBe(404);
  });

  it("cadastro com senha: sem trava de pagamento (fluxo inalterado)", async () => {
    const o = await office({ via: "password" });
    await expect(
      assertRegistrationDataComplete(prisma, o.userId),
    ).resolves.toBeUndefined();
    const state = await loadCheckoutState(o.userId);
    expect(["ready", "needs_org"]).toContain(state.kind);
    if (state.kind === "ready" || state.kind === "needs_org") {
      expect(state.registration.required).toBe(false);
      expect(state.registration.missingFields).toEqual([]);
    }
  });
});

describe("PUT /api/saas/assinaturas/dados-cadastrais (checkout)", () => {
  const ORIGIN = "http://localhost:3000";
  const req = (body: unknown) =>
    new NextRequest(`${ORIGIN}/api/saas/assinaturas/dados-cadastrais`, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify(body),
    });

  it("o titular logado grava os próprios dados e o pagamento destrava", async () => {
    const o = await office({ via: "google" });
    session.id = o.userId;
    const res = await checkoutPut(req(fullBody(randomCpf())));
    expect(res.status).toBe(200);
    expect((await res.json()).profileComplete).toBe(true);
    await expect(
      assertRegistrationDataComplete(prisma, o.userId),
    ).resolves.toBeUndefined();
    expect(
      await prisma.client.count({
        where: { tenantId: AGENCY_CRM_TENANT_ID, email: o.email },
      }),
    ).toBe(1);
  });

  it("campo a mais no corpo = 400", async () => {
    const o = await office({ via: "google" });
    session.id = o.userId;
    const res = await checkoutPut(
      req({ ...fullBody(randomCpf()), userId: "x" }),
    );
    expect(res.status).toBe(400);
  });
});
