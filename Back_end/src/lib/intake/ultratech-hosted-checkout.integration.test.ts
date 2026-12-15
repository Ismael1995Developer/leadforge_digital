/**
 * Checkout hospedado da Ultratech na LeadForge. Postgres de teste real; nenhum
 * e-mail, gateway ou Mercado Pago real é chamado (o "aprovado" do gateway é
 * simulado com o mesmo formato da reconsulta autenticada).
 *
 * Prova: a intake devolve um `checkoutUrl` https assinado; token ruim → 404;
 * o valor cobrado é o do servidor; abrir duas vezes não duplica cobrança; o
 * pagamento aprovado fica ligado ao projeto/cliente no espaço solar, com a
 * conferência de valor; o retorno vai só para a URL fixa da Ultratech.
 */

import { randomUUID } from "crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/cobranca/payment-confirmed-email", () => ({
  notifyPaymentConfirmedAfterSettlement: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return { ...actual, logCritical: vi.fn(), logWarn: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { logCritical } from "@backend/lib/observability/logger";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { resolveInvoiceCheckout } from "@backend/lib/cobranca/gate";
import { getInvoiceByShareToken } from "@backend/lib/cobranca";
import { applyGatewayResult } from "@backend/lib/pagamentos/reconciliacao";
import { mercadoPagoExternalReference } from "@backend/lib/pagamentos/mercadopago";
import { POST as intakeProjeto } from "@/app/api/public/projetos-solar/route";
import { POST as intakePlano } from "@/app/api/public/planos-ultratech/route";
import { POST as invoiceRoute } from "@/app/api/public/checkout/ultratech/[token]/invoice/route";
import {
  ensureUltratechCheckoutInvoice,
  loadUltratechCheckout,
  ULTRATECH_RETURN_URL,
} from "./ultratech-checkout";
import {
  ULTRATECH_CHECKOUT_TTL_MS,
  signUltratechCheckoutToken,
  verifyUltratechCheckoutToken,
} from "./ultratech-checkout-token";
import { precoMicrogeracao, precoPlano } from "./ultratech-precos";

requireTestDatabaseUrl();

const TENANT = "leadforge";
const SPACE = "solar";
const RUN = randomUUID().slice(0, 8);
const SECRET = `intake-${RUN}`;
const ORIGIN = "https://app.exemplo.test";

const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;
const logCriticalMock = logCritical as unknown as ReturnType<typeof vi.fn>;

const env = {
  AUTH_SECRET: process.env.AUTH_SECRET,
  NEXT_PUBLIC_BASE_URL: process.env.NEXT_PUBLIC_BASE_URL,
  LEADFORGE_INTAKE_SECRET: process.env.LEADFORGE_INTAKE_SECRET,
};

const emails: string[] = [];
const externalIds: string[] = [];
let ipSeq = 0;

function email(tag: string) {
  const e = `uthc-${tag}-${RUN}@exemplo.test`;
  emails.push(e);
  return e;
}

function nextIp() {
  ipSeq += 1;
  return `10.77.${Math.floor(ipSeq / 250)}.${ipSeq % 250}`;
}

function projetoRequest(
  fields: Record<string, string>,
  secret: string | null = SECRET,
) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const headers: Record<string, string> = { "x-forwarded-for": nextIp() };
  if (secret !== null) headers["x-intake-secret"] = secret;
  return new NextRequest("http://localhost/api/public/projetos-solar", {
    method: "POST",
    headers,
    body: fd,
  });
}

function planoRequest(body: unknown, secret: string | null = SECRET) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": nextIp(),
  };
  if (secret !== null) headers["x-intake-secret"] = secret;
  return new NextRequest("http://localhost/api/public/planos-ultratech", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function invoiceRequest(token: string) {
  return invoiceRoute(
    new NextRequest(
      `http://localhost/api/public/checkout/ultratech/${token}/invoice`,
      { method: "POST", headers: { "x-forwarded-for": nextIp() } },
    ),
    { params: Promise.resolve({ token }) },
  );
}

function tokenFrom(checkoutUrl: string): string {
  const prefix = `${ORIGIN}/checkout/ultratech/`;
  expect(checkoutUrl.startsWith(prefix)).toBe(true);
  return checkoutUrl.slice(prefix.length);
}

async function novoProjeto(tag: string, extra: Record<string, string> = {}) {
  const res = await intakeProjeto(
    projetoRequest({
      nome: `Cliente ${tag}`,
      whatsapp: "54999990000",
      email: email(tag),
      potenciaKwp: "5",
      ...extra,
    }),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as {
    projectId: string;
    valorDevido: number;
    checkoutUrl: string | null;
    checkoutExpiraEm: string | null;
  };
}

async function novoPlano(tag: string, plano = "Ultra", ciclo = "mensal") {
  const res = await intakePlano(
    planoRequest({
      nome: `Cliente ${tag}`,
      whatsapp: "54999990000",
      email: email(tag),
      plano,
      ciclo,
      valor: 1,
    }),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as {
    clientId: string;
    valorDevido: number;
    checkoutUrl: string | null;
  };
}

/** Simula o gateway: Payment criado por /api/pagamentos/criar + reconsulta. */
async function pagar(
  invoiceId: string,
  amount: number,
  status: "approved" | "pending" = "approved",
) {
  const externalId = `uthc-${RUN}-${randomUUID().slice(0, 8)}`;
  externalIds.push(externalId);
  const reference = `invoice:${invoiceId}`;
  await prisma.payment.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      provider: "mercadopago",
      externalId,
      status: "pending",
      amount,
      currency: "BRL",
      method: "pix",
      reference,
    },
  });
  await applyGatewayResult(externalId, {
    externalId,
    status,
    method: "pix",
    amount,
    paidAmount: amount,
    currency: "BRL",
    reference: mercadoPagoExternalReference(reference) ?? undefined,
  });
  return externalId;
}

beforeAll(() => {
  process.env.AUTH_SECRET = `auth-${RUN}`;
  process.env.NEXT_PUBLIC_BASE_URL = ORIGIN;
  process.env.LEADFORGE_INTAKE_SECRET = SECRET;
});

beforeEach(() => {
  sendEmailMock.mockClear();
  logCriticalMock.mockClear();
});

afterAll(async () => {
  process.env.AUTH_SECRET = env.AUTH_SECRET;
  process.env.NEXT_PUBLIC_BASE_URL = env.NEXT_PUBLIC_BASE_URL;
  process.env.LEADFORGE_INTAKE_SECRET = env.LEADFORGE_INTAKE_SECRET;

  const clients = await prisma.client.findMany({
    where: { tenantId: TENANT, space: SPACE, email: { in: emails } },
    select: { id: true },
  });
  const clientIds = clients.map((c) => c.id);
  const invoices = await prisma.invoice.findMany({
    where: { clientId: { in: clientIds } },
    select: { id: true },
  });
  const invoiceIds = invoices.map((i) => i.id);
  await prisma.payment.deleteMany({
    where: {
      OR: [
        { externalId: { in: externalIds } },
        { reference: { in: invoiceIds.map((id) => `invoice:${id}`) } },
        { reference: { in: clientIds } },
      ],
    },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: { invoiceId: { in: invoiceIds } },
  });
  await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  const projects = await prisma.project.findMany({
    where: { clientId: { in: clientIds } },
    select: { id: true },
  });
  await prisma.payment.deleteMany({
    where: { reference: { in: projects.map((p) => p.id) } },
  });
  await prisma.projectDocument.deleteMany({
    where: { clientId: { in: clientIds } },
  });
  await prisma.project.deleteMany({ where: { clientId: { in: clientIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
});

describe("intake devolve o checkout da LeadForge", () => {
  it("projeto: checkoutUrl https, assinado, com expiração", async () => {
    const before = Date.now();
    const r = await novoProjeto("proj-link");
    expect(r.valorDevido).toBe(precoMicrogeracao(5));
    const token = tokenFrom(r.checkoutUrl!);
    const claims = verifyUltratechCheckoutToken(token)!;
    expect(claims).toMatchObject({
      kind: "projeto",
      reference: r.projectId,
      valorCentavos: Math.round(precoMicrogeracao(5) * 100),
    });
    const exp = new Date(r.checkoutExpiraEm!).getTime();
    expect(exp).toBeGreaterThanOrEqual(before + ULTRATECH_CHECKOUT_TTL_MS);
    // Nenhum id interno solto na URL.
    expect(r.checkoutUrl).not.toContain(r.projectId);
  });

  it("plano: checkoutUrl https com o valor do servidor", async () => {
    const r = await novoPlano("plano-link", "Power", "anual");
    const claims = verifyUltratechCheckoutToken(tokenFrom(r.checkoutUrl!))!;
    expect(claims).toMatchObject({
      kind: "plano",
      reference: r.clientId,
      valorCentavos: precoPlano("Power", "anual") * 100,
    });
  });

  it("sem valor a cobrar → checkoutUrl null", async () => {
    const r = await novoProjeto("sem-valor", { potenciaKwp: "" });
    expect(r.valorDevido).toBe(0);
    expect(r.checkoutUrl).toBeNull();
    expect(r.checkoutExpiraEm).toBeNull();
  });

  it("base pública fora de https → checkoutUrl null", async () => {
    process.env.NEXT_PUBLIC_BASE_URL = "http://app.exemplo.test";
    try {
      const r = await novoProjeto("sem-https");
      expect(r.checkoutUrl).toBeNull();
    } finally {
      process.env.NEXT_PUBLIC_BASE_URL = ORIGIN;
    }
  });

  it("sem x-intake-secret ou com segredo errado → 401; sem segredo → 503", async () => {
    const campos = {
      nome: "Cliente",
      whatsapp: "54999990000",
      email: email("auth"),
    };
    expect((await intakeProjeto(projetoRequest(campos, null))).status).toBe(
      401,
    );
    expect((await intakeProjeto(projetoRequest(campos, "errado"))).status).toBe(
      401,
    );
    const plano = { ...campos, plano: "Ultra", ciclo: "mensal" };
    expect((await intakePlano(planoRequest(plano, null))).status).toBe(401);
    expect((await intakePlano(planoRequest(plano, "errado"))).status).toBe(401);

    delete process.env.LEADFORGE_INTAKE_SECRET;
    try {
      expect((await intakeProjeto(projetoRequest(campos))).status).toBe(503);
      expect((await intakePlano(planoRequest(plano))).status).toBe(503);
    } finally {
      process.env.LEADFORGE_INTAKE_SECRET = SECRET;
    }
  });
});

describe("token inválido → 404 genérico", () => {
  it("adulterado, expirado, de outro pedido ou com valor divergente", async () => {
    const r = await novoProjeto("token-ruim");
    const token = tokenFrom(r.checkoutUrl!);
    const valorCentavos = Math.round(r.valorDevido * 100);

    const [payload, signature] = token.split(".");
    const adulterado = `${payload}.${signature.slice(0, -2)}xx`;
    const outroProjeto = signUltratechCheckoutToken({
      kind: "projeto",
      reference: `inexistente-${RUN}`,
      valorCentavos,
    })!.token;
    const valorErrado = signUltratechCheckoutToken({
      kind: "projeto",
      reference: r.projectId,
      valorCentavos: 100,
    })!.token;
    const tipoErrado = signUltratechCheckoutToken({
      kind: "plano",
      reference: r.projectId,
      valorCentavos,
    })!.token;

    for (const ruim of [
      adulterado,
      outroProjeto,
      valorErrado,
      tipoErrado,
      "x",
    ]) {
      expect(await loadUltratechCheckout(ruim)).toBeNull();
      const res = await invoiceRequest(ruim);
      expect(res.status).toBe(404);
    }

    const expirado = Date.now() + ULTRATECH_CHECKOUT_TTL_MS + 1;
    expect(await loadUltratechCheckout(token, expirado)).toBeNull();
    await expect(
      ensureUltratechCheckoutInvoice(token, { now: new Date(expirado) }),
    ).rejects.toMatchObject({ name: "NotFoundError" });

    expect(
      await prisma.invoice.count({
        where: { notes: { contains: r.projectId } },
      }),
    ).toBe(0);
  });
});

describe("cobrança", () => {
  it("valor da Invoice = valor do servidor, mesmo com outro preço vindo do navegador", async () => {
    const r = await novoProjeto("valor", { precoEstimado: "1.00" });
    const token = tokenFrom(r.checkoutUrl!);
    const view = await loadUltratechCheckout(token);
    expect(view).toMatchObject({
      kind: "projeto",
      amount: precoMicrogeracao(5),
      alreadyPaid: false,
    });

    const res = await invoiceRequest(token);
    expect(res.status).toBe(200);
    const { chargeUrl } = (await res.json()) as { chargeUrl: string };
    expect(chargeUrl).toMatch(/^\/cobranca\/[0-9a-f-]{36}$/);
    const shareToken = chargeUrl.slice("/cobranca/".length);

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { shareToken },
    });
    expect(invoice).toMatchObject({
      tenantId: TENANT,
      space: SPACE,
      type: "RECEIVABLE",
      status: "PENDING",
    });
    expect(Number(invoice.amount)).toBe(precoMicrogeracao(5));
    expect(invoice.chargeSentAt).not.toBeNull();

    // O mesmo valor que /api/pagamentos/criar usa (nunca o do navegador).
    const gate = await resolveInvoiceCheckout(
      `invoice:${invoice.id}`,
      shareToken,
    );
    expect(gate.allowed).toBe(true);
    expect(gate.invoice?.amount).toBe(precoMicrogeracao(5));
    expect(gate.invoice?.space).toBe(SPACE);
  });

  it("abrir duas vezes (inclusive ao mesmo tempo) não duplica a cobrança", async () => {
    const r = await novoProjeto("idempotente");
    const token = tokenFrom(r.checkoutUrl!);
    const [a, b] = await Promise.all([
      ensureUltratechCheckoutInvoice(token),
      ensureUltratechCheckoutInvoice(token),
    ]);
    const c = await ensureUltratechCheckoutInvoice(token);
    expect(new Set([a.invoiceId, b.invoiceId, c.invoiceId]).size).toBe(1);
    expect(c.reused).toBe(true);
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: r.projectId },
      select: { clientId: true },
    });
    expect(
      await prisma.invoice.count({ where: { clientId: project.clientId! } }),
    ).toBe(1);
  });

  it("plano trocado: a cobrança antiga é cancelada e o link antigo deixa de valer", async () => {
    const tag = "troca-plano";
    const primeiro = await novoPlano(tag, "Ultra", "mensal");
    const t1 = tokenFrom(primeiro.checkoutUrl!);
    const inv1 = await ensureUltratechCheckoutInvoice(t1);

    const segundo = await novoPlano(tag, "Power", "mensal");
    expect(segundo.clientId).toBe(primeiro.clientId);
    const inv2 = await ensureUltratechCheckoutInvoice(
      tokenFrom(segundo.checkoutUrl!),
    );
    expect(inv2.invoiceId).not.toBe(inv1.invoiceId);

    const antiga = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv1.invoiceId },
    });
    expect(antiga.status).toBe("CANCELLED");
    expect(antiga.cancelReason).toBeTruthy();
    expect(await loadUltratechCheckout(t1)).toBeNull();
    const abertas = await prisma.invoice.count({
      where: { clientId: primeiro.clientId, status: "PENDING" },
    });
    expect(abertas).toBe(1);
  });

  it("pedido já pago pelo checkout antigo da Ultratech não ganha segunda cobrança", async () => {
    const r = await novoProjeto("legado");
    const externalId = `uthc-legado-${RUN}`;
    externalIds.push(externalId);
    await prisma.payment.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        provider: "mercadopago",
        externalId,
        status: "approved",
        amount: r.valorDevido,
        reference: r.projectId,
      },
    });
    const token = tokenFrom(r.checkoutUrl!);
    expect((await loadUltratechCheckout(token))?.alreadyPaid).toBe(true);
    const res = await invoiceRequest(token);
    expect(res.status).toBe(409);
  });
});

describe("pagamento aprovado", () => {
  it("projeto: Invoice PAID, Payment no espaço solar ligado ao projeto, sem duplicar no replay", async () => {
    const r = await novoProjeto("pago-projeto");
    const token = tokenFrom(r.checkoutUrl!);
    const { invoiceId } = await ensureUltratechCheckoutInvoice(token);

    const externalId = await pagar(invoiceId, r.valorDevido);
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
    });
    expect(invoice.status).toBe("PAID");

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { externalId },
    });
    expect(payment.id).toBe(invoice.paymentId);
    expect(payment.space).toBe(SPACE);
    expect(payment.metadata).toMatchObject({
      ultratech: { kind: "projeto", projectId: r.projectId },
    });

    const project = await prisma.project.findUniqueOrThrow({
      where: { id: r.projectId },
      select: { data: true },
    });
    expect(
      (project.data as Record<string, unknown>).checkoutUltratech,
    ).toMatchObject({ invoiceId, paymentId: payment.id });
    expect(logCriticalMock).not.toHaveBeenCalled();

    // Replay do webhook: nada novo.
    await applyGatewayResult(externalId, {
      externalId,
      status: "approved",
      method: "pix",
      amount: r.valorDevido,
      paidAmount: r.valorDevido,
      currency: "BRL",
      reference:
        mercadoPagoExternalReference(`invoice:${invoiceId}`) ?? undefined,
    });
    expect(
      await prisma.payment.count({
        where: { reference: `invoice:${invoiceId}`, status: "approved" },
      }),
    ).toBe(1);

    // Pago: a página mostra "já confirmado" e não cria outra cobrança.
    expect((await loadUltratechCheckout(token))?.alreadyPaid).toBe(true);
    expect((await invoiceRequest(token)).status).toBe(409);
  });

  it("plano: e-mails de confirmação saem uma vez só", async () => {
    const r = await novoPlano("pago-plano", "Ultra", "mensal");
    const { invoiceId } = await ensureUltratechCheckoutInvoice(
      tokenFrom(r.checkoutUrl!),
    );
    const externalId = await pagar(invoiceId, r.valorDevido);
    await applyGatewayResult(externalId, {
      externalId,
      status: "approved",
      method: "pix",
      amount: r.valorDevido,
      paidAmount: r.valorDevido,
      currency: "BRL",
      reference:
        mercadoPagoExternalReference(`invoice:${invoiceId}`) ?? undefined,
    });

    const subjects = sendEmailMock.mock.calls.map(
      (c) => (c[0] as { subject: string }).subject,
    );
    expect(
      subjects.filter((s) => s === "Pagamento confirmado — Ultratech Sistemas"),
    ).toHaveLength(1);
    expect(
      subjects.filter((s) => s.startsWith("Nova assinatura paga")),
    ).toHaveLength(1);

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { externalId },
    });
    expect(payment.space).toBe(SPACE);
    expect(payment.metadata).toMatchObject({
      ultratech: { kind: "plano", clientId: r.clientId },
    });
  });

  it("aprovado abaixo do devido não liquida (fica para revisão) e não confirma", async () => {
    const r = await novoPlano("pago-menos", "Ultra", "mensal");
    const { invoiceId } = await ensureUltratechCheckoutInvoice(
      tokenFrom(r.checkoutUrl!),
    );
    await pagar(invoiceId, 1);
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
    });
    expect(invoice.status).toBe("PENDING");
    expect(invoice.paymentId).toBeNull();
    expect(sendEmailMock).not.toHaveBeenCalled();
    const client = await prisma.client.findUniqueOrThrow({
      where: { id: r.clientId },
      select: { data: true },
    });
    expect(
      (client.data as Record<string, { pagoEm?: string }>).checkoutUltratech
        ?.pagoEm,
    ).toBeUndefined();
  });
});

describe("retorno para a Ultratech", () => {
  it("só a fatura do checkout da Ultratech leva a URL fixa", async () => {
    const r = await novoProjeto("retorno");
    const { chargeUrl } = await ensureUltratechCheckoutInvoice(
      tokenFrom(r.checkoutUrl!),
    );
    const view = await getInvoiceByShareToken(
      chargeUrl.slice("/cobranca/".length),
    );
    expect(view?.returnUrl).toBe(ULTRATECH_RETURN_URL);
    expect(ULTRATECH_RETURN_URL).toBe(
      "https://ultratechsistemas.com.br/obrigado",
    );
    expect(view?.brandName).toBe("Ultratech Sistemas");

    // Fatura comum do mesmo espaço: sem botão de volta.
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: r.projectId },
      select: { clientId: true },
    });
    const comum = await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: project.clientId,
        type: "RECEIVABLE",
        description: "Fatura comum",
        amount: 10,
        dueDate: new Date(),
        shareToken: randomUUID(),
      },
    });
    const viewComum = await getInvoiceByShareToken(comum.shareToken!);
    expect(viewComum?.returnUrl).toBeUndefined();
  });
});
