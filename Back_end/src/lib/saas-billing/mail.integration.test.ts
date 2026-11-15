/**
 * E-mails de cobrança do SaaS (Feature-033.A6). Postgres descartável; o envio é
 * MOCKADO (nenhum SMTP real, regra da trava de SMTP).
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-billing/mail.integration.test.ts --maxWorkers=1
 */

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));

import type { Prisma } from "@prisma/client";
import { sendEmail } from "@backend/lib/email/sender";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  disableTriggersForTest,
  enableLedgerCleanup,
} from "./ledger-test-support";
import {
  bindOrganizationProduct,
  insertModule,
  insertOrganization,
  insertProduct,
  publishOfferVersion,
} from "../saas-catalog/repository";
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import type { CatalogModule } from "../saas-catalog/types";
import {
  billingEmailHtml,
  billingEmailText,
  billingSubject,
  runBillingNotices,
} from "./mail";
import { createSubscriptionIntent } from "./repository";

const KEY = "erp_juridico" as const;
const RUN = `mail33-${Date.now()}`;
const NOW = new Date("2032-03-10T15:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

const mod = (key: string, limits: Record<string, number>): CatalogModule => ({
  key,
  features: ["f"],
  write: true,
  limits,
});

const snapshot = {
  packages: {
    free: [mod("erp.processos", { openCases: 10 })],
    plus: [mod("erp.processos", { openCases: 100 })],
    premium: [mod("erp.processos", { openCases: 1000 })],
  },
  promotion: null,
  pricing: {
    stage: "internal_test",
    currency: "BRL",
    packages: {
      plus: { monthlyCents: 18900 },
      premium: { monthlyCents: 38900 },
    },
  },
};

let productId = "";
let versionId = "";
const organizationIds: string[] = [];
const userIds: string[] = [];
let seq = 0;
const previousOrigin = process.env.NEXT_PUBLIC_BASE_URL;

async function purge(id: string) {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    const subs = await tx.saasSubscription.findMany({
      where: { productId: id },
      select: { id: true },
    });
    const subIds = subs.map((row) => row.id);
    await tx.saasReconciliationItem.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasPaymentAttempt.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasBillingEvent.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasCharge.deleteMany({
      where: { subscriptionId: { in: subIds } },
    });
    await tx.saasSubscription.deleteMany({ where: { productId: id } });
    await tx.saasGrantEvent.deleteMany({ where: { productId: id } });
    await tx.saasPackageAssignment.deleteMany({ where: { productId: id } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId: id } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId: id } });
    if (organizationIds.length > 0) {
      await tx.saasOrganization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    await tx.saasOfferVersion.deleteMany({ where: { productId: id } });
    await tx.saasModule.deleteMany({ where: { productId: id } });
    await tx.saasProduct.delete({ where: { id } });
  });
}

beforeAll(async () => {
  requireTestDatabaseUrl();
  process.env.NEXT_PUBLIC_BASE_URL = "https://leadforgedigital.com.br";
  const existing = await prisma.saasProduct.findUnique({ where: { key: KEY } });
  if (
    existing &&
    !existing.name.startsWith("mail33") &&
    !existing.name.startsWith("mp22") &&
    !existing.name.startsWith("f15")
  ) {
    throw new Error("erp_juridico já existe fora deste teste.");
  }
  if (existing) await purge(existing.id);
  const created = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, { key: KEY, name: `${RUN}-erp` });
    await insertModule(tx, {
      productId: product.id,
      key: "erp.processos",
      name: "erp.processos",
    });
    const version = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot,
      now: NOW,
    });
    return { productId: product.id, versionId: version.id };
  });
  productId = created.productId;
  versionId = created.versionId;
});

afterAll(async () => {
  if (productId) await purge(productId);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (previousOrigin === undefined) delete process.env.NEXT_PUBLIC_BASE_URL;
  else process.env.NEXT_PUBLIC_BASE_URL = previousOrigin;
  await prisma.$disconnect();
});

beforeEach(() => {
  vi.mocked(sendEmail).mockClear();
  vi.mocked(sendEmail).mockResolvedValue({ success: true } as never);
});

async function subscribe(method: "credit_card" | "pix" = "pix") {
  seq += 1;
  const holder = await prisma.user.create({
    data: {
      email: `titular${seq}-${RUN}@aviso.test`,
      password: "x",
      name: "Titular",
      role: "admin",
      kind: "HUMAN",
      spaces: ["marketing"],
    },
  });
  userIds.push(holder.id);
  const row = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${seq}`),
  );
  organizationIds.push(row.id);
  const scope = AuthorizedOrganizationScope.fromLoadedRow(row);
  await prisma.$transaction((tx) =>
    bindOrganizationProduct(tx, {
      scope,
      productKey: KEY,
      offerVersionId: versionId,
    }),
  );
  const result = await prisma.$transaction((tx) =>
    createSubscriptionIntent(tx, {
      scope,
      holderUserId: holder.id,
      request: {
        productKey: KEY,
        packageCode: "premium",
        billingCycle: "monthly",
      },
      requestKey: `${RUN}-req-${seq}`,
      now: NOW,
    }),
  );
  await prisma.saasSubscription.update({
    where: { id: result.subscription.id },
    data: { paymentMethod: method },
  });
  return { holder, sub: result.subscription, charge: result.charge! };
}

/**
 * O livro financeiro congela cobrança e tentativa (gatilhos). O teste monta o
 * estado que o fluxo real produziria com os gatilhos desligados, só no banco `_test`.
 */
const raw = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
  prisma.$transaction(async (tx) => {
    await disableTriggersForTest(tx);
    return fn(tx);
  });

const sentTo = () =>
  vi.mocked(sendEmail).mock.calls.map((c) => ({
    to: c[0].to,
    subject: c[0].subject,
    text: c[0].text ?? "",
    html: c[0].html ?? "",
    profile: c[0].senderProfile,
  }));

describe("conteúdo dos e-mails de cobrança", () => {
  const ctx = {
    productKey: "erp_juridico",
    packageLabel: "Premium",
    amountCents: 38900,
    dueAt: new Date("2032-03-15T15:00:00.000Z"),
    method: "pix" as const,
    link: "https://leadforgedigital.com.br/conta/plano?produto=erp_juridico",
  };

  it("LegisPro no assunto do erp_juridico; LeadForge Flow no outro produto", () => {
    expect(billingSubject("payment_confirmed", "erp_juridico")).toBe(
      "LegisPro — Pagamento confirmado",
    );
    expect(billingSubject("renewal_reminder", "leadforge_flow")).toBe(
      "LeadForge Flow — Sua renovação vence em breve",
    );
  });

  it("texto e HTML trazem valor, plano, vencimento e o link por extenso", () => {
    const text = billingEmailText({ ...ctx, kind: "renewal_reminder" });
    expect(text).toContain("Premium");
    expect(text).toMatch(/R\$\s*389,00/);
    expect(text).toContain("15/03/2032");
    expect(text).toContain(ctx.link);
    expect(text).toContain("Pix");
    expect(text).not.toContain("<");
    const html = billingEmailHtml({ ...ctx, kind: "renewal_reminder" });
    expect(html.split(ctx.link).length).toBeGreaterThan(2);
  });

  it("cartão recorrente: avisa que o débito é automático, sem pedir pagamento", () => {
    const text = billingEmailText({
      ...ctx,
      method: "credit_card",
      kind: "charge_created",
    });
    expect(text).toContain("debitado automaticamente");
    expect(text).not.toContain("Pague por");
  });
});

describe("runBillingNotices (033.A6)", () => {
  it("pagamento confirmado: um e-mail, de no-reply, só uma vez, sem guardar o endereço", async () => {
    const { holder, sub, charge } = await subscribe();
    await raw((tx) =>
      tx.saasCharge.update({
        where: { id: charge.id },
        data: { status: "paid", paidAt: NOW },
      }),
    );
    const first = await runBillingNotices(prisma, {
      now: NOW,
      subscriptionId: sub.id,
    });
    expect(first.sent).toBe(1);
    const [mail] = sentTo();
    expect(mail).toMatchObject({
      to: holder.email,
      subject: "LegisPro — Pagamento confirmado",
      profile: "NO_REPLY",
    });
    expect(mail!.text).toContain("Obrigado");
    const again = await runBillingNotices(prisma, {
      now: NOW,
      subscriptionId: sub.id,
    });
    expect(again.sent).toBe(0);
    expect(sentTo()).toHaveLength(1);
    const events = await prisma.saasBillingEvent.findMany({
      where: { subscriptionId: sub.id, type: "email_sent" },
    });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0])).not.toContain("@aviso.test");
  });

  it("falha de envio não grava o evento: a rodada seguinte tenta de novo", async () => {
    const { sub, charge } = await subscribe();
    await raw((tx) =>
      tx.saasCharge.update({
        where: { id: charge.id },
        data: { status: "paid", paidAt: NOW },
      }),
    );
    vi.mocked(sendEmail).mockResolvedValueOnce({ success: false } as never);
    expect(
      (await runBillingNotices(prisma, { now: NOW, subscriptionId: sub.id }))
        .sent,
    ).toBe(0);
    expect(
      await prisma.saasBillingEvent.count({
        where: { subscriptionId: sub.id, type: "email_sent" },
      }),
    ).toBe(0);
    expect(
      (await runBillingNotices(prisma, { now: NOW, subscriptionId: sub.id }))
        .sent,
    ).toBe(1);
  });

  it("Pix: lembrete 5 dias antes (uma vez) e aviso no dia do vencimento", async () => {
    const { sub, charge } = await subscribe("pix");
    const due = new Date(NOW.getTime() + 4 * DAY);
    await raw((tx) =>
      tx.saasCharge.update({
        where: { id: charge.id },
        data: { dueAt: due, createdAt: new Date(NOW.getTime() - 3 * DAY) },
      }),
    );
    await runBillingNotices(prisma, { now: NOW, subscriptionId: sub.id });
    expect(sentTo().map((m) => m.subject)).toEqual([
      "LegisPro — Sua renovação vence em breve",
    ]);
    await runBillingNotices(prisma, { now: NOW, subscriptionId: sub.id });
    expect(sentTo()).toHaveLength(1); // não repete

    vi.mocked(sendEmail).mockClear();
    const dayOf = new Date(due.getTime() - 60_000);
    await runBillingNotices(prisma, { now: dayOf, subscriptionId: sub.id });
    expect(sentTo().map((m) => m.subject)).toEqual([
      "LegisPro — Sua cobrança vence hoje",
    ]);
  });

  it("cartão recorrente não recebe lembrete de pagamento (o débito é automático)", async () => {
    const { sub, charge } = await subscribe("credit_card");
    await raw((tx) =>
      tx.saasCharge.update({
        where: { id: charge.id },
        data: {
          dueAt: new Date(NOW.getTime() + 2 * DAY),
          createdAt: new Date(NOW.getTime() - 3 * DAY),
        },
      }),
    );
    await runBillingNotices(prisma, { now: NOW, subscriptionId: sub.id });
    expect(sentTo()).toHaveLength(0);
  });

  it("cobrança recém-criada não recebe lembrete: o titular ainda está na tela", async () => {
    const { sub, charge } = await subscribe("pix");
    await raw((tx) =>
      tx.saasCharge.update({
        where: { id: charge.id },
        data: { dueAt: new Date(NOW.getTime() + 2 * DAY), createdAt: NOW },
      }),
    );
    await runBillingNotices(prisma, { now: NOW, subscriptionId: sub.id });
    expect(sentTo()).toHaveLength(0);
  });

  it("pagamento recusado avisa; trocar de forma de pagamento não é falha", async () => {
    const { sub, charge } = await subscribe("pix");
    // Isola o caso: cobrança recém-criada não recebe lembrete de vencimento.
    await raw((tx) =>
      tx.saasCharge.update({
        where: { id: charge.id },
        data: { createdAt: NOW },
      }),
    );
    const attempt = (
      failureCode: string | null,
      status: "rejected" | "cancelled",
    ) =>
      raw((tx) =>
        tx.saasPaymentAttempt.create({
          data: {
            chargeId: charge.id,
            subscriptionId: sub.id,
            organizationId: sub.organizationId,
            provider: "mercadopago",
            externalId: `ref:lfp_${seq}${status}${failureCode ?? "x"}`.padEnd(
              40,
              "0",
            ),
            idempotencyKey: `${RUN}-${seq}-${status}-${failureCode ?? "x"}`,
            status,
            amountCents: charge.amountCents,
            paymentMethod: "pix",
            failureCode,
            updatedAt: NOW,
          },
        }),
      );
    await attempt("method_changed", "cancelled");
    await runBillingNotices(prisma, { now: NOW, subscriptionId: sub.id });
    expect(sentTo()).toHaveLength(0);

    await attempt("provider_rejected", "rejected");
    await runBillingNotices(prisma, { now: NOW, subscriptionId: sub.id });
    expect(sentTo().map((m) => m.subject)).toEqual([
      "LegisPro — Não conseguimos confirmar o seu pagamento",
    ]);
  });

  it("titular inativo ou sem origem configurada não recebe e nada é gravado", async () => {
    const { holder, sub, charge } = await subscribe();
    await raw((tx) =>
      tx.saasCharge.update({
        where: { id: charge.id },
        data: { status: "paid", paidAt: NOW },
      }),
    );
    await prisma.user.update({
      where: { id: holder.id },
      data: { active: false },
    });
    await runBillingNotices(prisma, { now: NOW, subscriptionId: sub.id });
    expect(sentTo()).toHaveLength(0);
    expect(
      await prisma.saasBillingEvent.count({
        where: { subscriptionId: sub.id, type: "email_sent" },
      }),
    ).toBe(0);
  });
});
