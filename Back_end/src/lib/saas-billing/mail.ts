/**
 * E-mails de cobrança do SaaS (Feature-033.A6): cobrança gerada, pagamento
 * confirmado, falha no pagamento e avisos de renovação (5 dias antes e no dia
 * do vencimento, com o link para pagar). Remetente `NO_REPLY`
 * (no-reply@leadforgedigital.com.br); "LegisPro" no assunto quando o produto é
 * o `erp_juridico`.
 *
 * Regras:
 * - efeito colateral: NUNCA lança nem derruba a ação principal (webhook,
 *   conciliação, job); falha de envio fica para a próxima rodada;
 * - idempotente: cada aviso grava um `SaasBillingEvent` (`type: "email_sent"`,
 *   `dedupKey: mail:<tipo>:<id>`) só DEPOIS de enviado; repetir o job não
 *   reenvia. O evento não guarda o e-mail do destinatário (só o tipo);
 * - sem dado de cartão e sem payload de provedor: só valor, plano e datas;
 * - o link leva a `/conta/plano`, onde o servidor gera o Pix/checkout.
 */

import { billingBrand, brl } from "./format";
import { runSaasBusinessNotices } from "../saas-notifications/events";
import type { PrismaClient } from "@prisma/client";
import {
  brandedButton,
  brandedEmailShell,
  brandedHighlight,
  brandedParagraph,
  brandedSummary,
  type EmailTheme,
} from "@backend/lib/email/layout/branded-shell";
import { sendEmail } from "@backend/lib/email/sender";
import { authorizedEmailOrigin } from "@backend/lib/public-origin";
import { escapeHtml } from "@backend/lib/shared/html";
import { loadPackageLabels } from "../saas-catalog/package-labels";
import { getPublicOffer, type PublicOffer } from "../saas-catalog/public-offer";
import type {
  SaasBillingCycle,
  SaasPackageCode,
  SaasProductKey,
} from "../saas-catalog/types";
import { LEGISPRO_PRODUCT_KEY, productEmailTheme } from "./email-theme";
import { isMercadoPagoMode, resolveSaasBillingMode } from "./mode";
import {
  SAAS_PAYMENT_METHOD_LABEL,
  type SaasPaymentMethodCode,
} from "./payment-method";
import { pickUpgrade, type UpgradeOffer } from "./upgrade-offer";

export type BillingMailKind =
  | "charge_created"
  | "payment_confirmed"
  | "payment_failed"
  | "renewal_reminder"
  | "due_today";

export interface BillingMailContext {
  kind: BillingMailKind;
  productKey: string;
  packageLabel: string;
  amountCents: number;
  dueAt: Date;
  method: SaasPaymentMethodCode;
  link: string;
  /** Ciclo da cobrança (Feature-037: aparece no resumo do e-mail com marca). */
  cycle?: SaasBillingCycle;
  /**
   * Origem pública (`authorizedEmailOrigin`): logo e link absoluto da oferta.
   * Sem ela, o e-mail sai no layout simples.
   */
  base?: string;
  /** Próximo plano (Feature-037); só nos tipos de `UPGRADE_KINDS`. */
  upgrade?: UpgradeOffer | null;
}

/**
 * Onde entra a oferta de upgrade (Feature-037, D1): só nos e-mails positivos.
 * Falha de pagamento e "vence hoje" ficam sem oferta.
 */
export const UPGRADE_KINDS: ReadonlySet<BillingMailKind> = new Set([
  "payment_confirmed",
  "charge_created",
  "renewal_reminder",
]);

const day = (date: Date) =>
  date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

// `brl` e `billingBrand` moram em `./format` (Feature-035: compartilhados com
// os avisos à equipe); o reexport mantém quem importava daqui.
export { billingBrand } from "./format";

const SUBJECT: Record<BillingMailKind, string> = {
  charge_created: "Nova cobrança gerada",
  payment_confirmed: "Pagamento confirmado",
  payment_failed: "Não conseguimos confirmar o seu pagamento",
  renewal_reminder: "Sua renovação vence em breve",
  due_today: "Sua cobrança vence hoje",
};

export function billingSubject(
  kind: BillingMailKind,
  productKey: string,
): string {
  return `${billingBrand(productKey)} — ${SUBJECT[kind]}`;
}

function lines(ctx: BillingMailContext): string[] {
  const brand = billingBrand(ctx.productKey);
  const amount = brl(ctx.amountCents);
  const how =
    ctx.method === "credit_card"
      ? "O valor é debitado automaticamente no seu cartão de crédito."
      : `Pague por ${SAAS_PAYMENT_METHOD_LABEL[ctx.method]} pelo link abaixo.`;
  switch (ctx.kind) {
    case "charge_created":
      return [
        `Geramos a cobrança do plano ${ctx.packageLabel} do ${brand}: ${amount}, com vencimento em ${day(ctx.dueAt)}.`,
        how,
      ];
    case "payment_confirmed":
      return [
        `Recebemos o pagamento de ${amount} do plano ${ctx.packageLabel} do ${brand}. Obrigado!`,
        // Feature-036: o pagamento garante o acesso. O LegisPro manda o acesso
        // (botão "Definir minha senha", link de uso único — legispro#32) quando
        // o escritório é criado; aqui só lembramos como entrar, sem senha.
        ctx.productKey === "erp_juridico"
          ? "Seu acesso está em dia. Para entrar no LegisPro, use o link de acesso que enviamos para este e-mail (assunto “Seu escritório no Legispro está pronto”) ou o botão Abrir LegisPro na sua assinatura."
          : "Seu acesso está em dia.",
      ];
    case "payment_failed":
      return [
        `Não conseguimos confirmar o pagamento de ${amount} do plano ${ctx.packageLabel} do ${brand}.`,
        "O pagamento pode ter sido recusado ou o código Pix expirou. Você pode tentar de novo, por qualquer forma de pagamento, pelo link abaixo.",
      ];
    case "renewal_reminder":
      return [
        `A renovação do plano ${ctx.packageLabel} do ${brand} (${amount}) vence em ${day(ctx.dueAt)}.`,
        how,
      ];
    case "due_today":
      return [
        `A cobrança do plano ${ctx.packageLabel} do ${brand} (${amount}) vence hoje.`,
        how,
      ];
  }
}

/**
 * Rodapé: "se você já pagou" só faz sentido em aviso de cobrança — no
 * "Pagamento confirmado" e na falha ele confundia (Feature-037).
 */
function footerNote(kind: BillingMailKind): string {
  return kind === "payment_confirmed" || kind === "payment_failed"
    ? "Esta mensagem é automática."
    : "Esta mensagem é automática. Se você já pagou, desconsidere.";
}

const CYCLE_LABEL: Record<SaasBillingCycle, string> = {
  monthly: "mensal",
  yearly: "anual",
};
const PER_CYCLE: Record<SaasBillingCycle, string> = {
  monthly: "mês",
  yearly: "ano",
};

/** Oferta visível neste e-mail, com o link absoluto; `null` se não entra. */
function visibleUpgrade(
  ctx: BillingMailContext,
): (UpgradeOffer & { url: string }) | null {
  if (!ctx.upgrade || !ctx.base || !UPGRADE_KINDS.has(ctx.kind)) return null;
  return { ...ctx.upgrade, url: `${ctx.base}${ctx.upgrade.path}` };
}

function upgradeTextLine(up: UpgradeOffer & { url: string }): string {
  return up.kind === "yearly"
    ? `Passe o ${up.targetLabel} para o anual e economize ${brl(up.savingsCents ?? 0)} (${brl(up.priceCents)}/ano, a partir da próxima renovação): ${up.url}`
    : `Conheça o plano ${up.targetLabel}: ${brl(up.priceCents)}/${PER_CYCLE[up.cycle]}, a partir da próxima renovação: ${up.url}`;
}

export function billingEmailText(ctx: BillingMailContext): string {
  const withLink =
    ctx.kind !== "payment_confirmed" && ctx.method !== "credit_card";
  const up = visibleUpgrade(ctx);
  return [
    ...lines(ctx),
    "",
    withLink || ctx.kind === "payment_failed"
      ? `Pagar ou ver a assinatura: ${ctx.link}`
      : `Ver a assinatura: ${ctx.link}`,
    ...(up ? ["", upgradeTextLine(up)] : []),
    "",
    footerNote(ctx.kind),
  ].join("\n");
}

export function billingEmailHtml(ctx: BillingMailContext): string {
  const theme = ctx.base ? productEmailTheme(ctx.productKey, ctx.base) : null;
  if (theme) return brandedBillingHtml(ctx, theme);
  const paragraphs = lines(ctx)
    .map((line) => `<p>${line}</p>`)
    .join("");
  return `${paragraphs}<p><a href="${ctx.link}">Abrir minha assinatura</a></p><p>Se o botão não abrir, copie este endereço no navegador:<br/>${ctx.link}</p><p style="color:#666;font-size:12px">${footerNote(ctx.kind)}</p>`;
}

// ---------------------------------------------------------------------------
// Layout com a marca do produto (Feature-037)
// ---------------------------------------------------------------------------

const PREHEADER: Record<BillingMailKind, string> = {
  charge_created: "A cobrança da sua renovação está disponível.",
  payment_confirmed: "Recebemos o seu pagamento. Obrigado!",
  payment_failed: "Tente de novo pelo link, com qualquer forma de pagamento.",
  renewal_reminder: "Sua renovação está chegando.",
  due_today: "A cobrança da sua assinatura vence hoje.",
};

function brandedIntro(ctx: BillingMailContext, brand: string): string[] {
  const how =
    ctx.method === "credit_card"
      ? "O valor é debitado automaticamente no seu cartão de crédito."
      : `Pague por ${SAAS_PAYMENT_METHOD_LABEL[ctx.method]} pelo botão abaixo.`;
  switch (ctx.kind) {
    case "charge_created":
      return ["Geramos a cobrança da renovação da sua assinatura.", how];
    case "payment_confirmed":
      return [
        `Recebemos o seu pagamento. Obrigado por confiar no ${brand}!`,
        ctx.productKey === LEGISPRO_PRODUCT_KEY
          ? "Seu acesso está em dia. Para entrar no LegisPro, use o link de acesso que enviamos para este e-mail (assunto “Seu escritório no Legispro está pronto”) ou o botão Abrir LegisPro na sua assinatura."
          : "Seu acesso está em dia.",
      ];
    case "payment_failed":
      return [
        "Não conseguimos confirmar o pagamento da sua assinatura.",
        "O pagamento pode ter sido recusado ou o código Pix expirou. Você pode tentar de novo, por qualquer forma de pagamento, pelo botão abaixo.",
      ];
    case "renewal_reminder":
      return [`Sua renovação vence em ${day(ctx.dueAt)}.`, how];
    case "due_today":
      return ["A cobrança da sua assinatura vence hoje.", how];
  }
}

const BUTTON: Record<BillingMailKind, string> = {
  charge_created: "Ver a cobrança",
  payment_confirmed: "Abrir minha assinatura",
  payment_failed: "Tentar de novo",
  renewal_reminder: "Ver a cobrança",
  due_today: "Pagar agora",
};

function brandedBillingHtml(
  ctx: BillingMailContext,
  theme: EmailTheme,
): string {
  const brand = billingBrand(ctx.productKey);
  const plan = ctx.cycle
    ? `${ctx.packageLabel} · ${CYCLE_LABEL[ctx.cycle]}`
    : ctx.packageLabel;
  const rows: [string, string][] = [
    ["Plano", escapeHtml(plan)],
    [
      ctx.kind === "payment_confirmed" ? "Valor pago" : "Valor",
      escapeHtml(brl(ctx.amountCents)),
    ],
  ];
  if (ctx.kind !== "payment_confirmed" && ctx.kind !== "payment_failed") {
    rows.push(["Vencimento", escapeHtml(day(ctx.dueAt))]);
  }
  rows.push([
    "Forma de pagamento",
    escapeHtml(SAAS_PAYMENT_METHOD_LABEL[ctx.method]),
  ]);

  const [intro, ...rest] = brandedIntro(ctx, brand);
  const up = visibleUpgrade(ctx);
  const offer = up
    ? up.kind === "yearly"
      ? brandedHighlight(theme, {
          eyebrow: "Economize no anual",
          title: escapeHtml(
            `Passe o ${up.targetLabel} para o anual e economize ${brl(up.savingsCents ?? 0)}`,
          ),
          text: escapeHtml(
            `${up.targetLabel} anual por ${brl(up.priceCents)}/ano, a partir da próxima renovação. Você continua com tudo o que já usa hoje.`,
          ),
          bullets: [],
          href: up.url,
          cta: "Mudar para o anual",
        })
      : brandedHighlight(theme, {
          eyebrow: "Próximo passo para o seu escritório",
          title: escapeHtml(`Conheça o plano ${up.targetLabel}`),
          text: escapeHtml(
            `Por ${brl(up.priceCents)}/${PER_CYCLE[up.cycle]}, a partir da próxima renovação. A troca é feita na sua assinatura, sem perder nada do que já está no ${brand}.`,
          ),
          bullets: up.highlights.map(escapeHtml),
          href: up.url,
          cta: escapeHtml(`Quero o ${up.targetLabel}`),
        })
    : "";

  const inner = [
    brandedParagraph(escapeHtml(intro)),
    brandedSummary(theme, rows),
    ...rest.map((line) => brandedParagraph(escapeHtml(line))),
    brandedButton(theme, ctx.link, BUTTON[ctx.kind]),
    offer,
  ].join("");
  return brandedEmailShell(theme, {
    preheader: PREHEADER[ctx.kind],
    title: SUBJECT[ctx.kind],
    inner,
    footerNote: footerNote(ctx.kind),
  });
}

/** Oferta pública por produto, lida uma vez por rodada do job. */
export type OfferCache = Map<string, Promise<PublicOffer | null>>;

function offerFor(
  db: PrismaClient,
  cache: OfferCache,
  productKey: SaasProductKey,
): Promise<PublicOffer | null> {
  let hit = cache.get(productKey);
  if (!hit) {
    hit = getPublicOffer(db, productKey);
    cache.set(productKey, hit);
  }
  return hit;
}

// ---------------------------------------------------------------------------
// Envio com dedup
// ---------------------------------------------------------------------------

const dedupKey = (kind: BillingMailKind, id: string) => `mail:${kind}:${id}`;

async function alreadySent(db: PrismaClient, key: string): Promise<boolean> {
  return (
    (await db.saasBillingEvent.findUnique({
      where: { dedupKey: key },
      select: { id: true },
    })) !== null
  );
}

interface Target {
  kind: BillingMailKind;
  /** Chave da ocorrência (cobrança ou tentativa). */
  entityId: string;
  subscriptionId: string;
  chargeId: string;
}

async function deliver(
  db: PrismaClient,
  target: Target,
  offers: OfferCache = new Map(),
): Promise<boolean> {
  const key = dedupKey(target.kind, target.entityId);
  if (await alreadySent(db, key)) return false;
  const charge = await db.saasCharge.findUnique({
    where: { id: target.chargeId },
    select: {
      amountCents: true,
      dueAt: true,
      packageCode: true,
      billingCycle: true,
      subscription: {
        select: {
          holderUserId: true,
          paymentMethod: true,
          product: { select: { key: true } },
        },
      },
    },
  });
  if (!charge) return false;
  const holder = await db.user.findUnique({
    where: { id: charge.subscription.holderUserId },
    select: { email: true, active: true },
  });
  const base = authorizedEmailOrigin();
  if (!holder?.active || !holder.email || !base) return false;

  const productKey = charge.subscription.product.key;
  const labels = await loadPackageLabels(db);
  // Feature-037: oferta só no LegisPro (D4) e só nos e-mails positivos (D1);
  // preço da oferta pública vigente, nunca de outro lugar.
  const upgrade =
    productKey === LEGISPRO_PRODUCT_KEY && UPGRADE_KINDS.has(target.kind)
      ? pickUpgrade({
          offer: await offerFor(db, offers, LEGISPRO_PRODUCT_KEY),
          packageCode: charge.packageCode as SaasPackageCode,
          cycle: charge.billingCycle as SaasBillingCycle,
        })
      : null;
  const ctx: BillingMailContext = {
    kind: target.kind,
    productKey,
    packageLabel: labels[charge.packageCode] ?? charge.packageCode,
    amountCents: charge.amountCents,
    dueAt: charge.dueAt,
    method: charge.subscription.paymentMethod,
    link: `${base}/conta/plano?produto=${productKey}`,
    cycle: charge.billingCycle as SaasBillingCycle,
    base,
    upgrade,
  };
  const result = await sendEmail({
    to: holder.email,
    subject: billingSubject(target.kind, productKey),
    html: billingEmailHtml(ctx),
    text: billingEmailText(ctx),
    senderProfile: "NO_REPLY",
  });
  // `sendEmail` não lança: devolve { success: false }. Falhou → não grava; a
  // próxima rodada tenta de novo.
  if ((result as { success?: boolean }).success === false) return false;
  await db.saasBillingEvent.createMany({
    data: [
      {
        subscriptionId: target.subscriptionId,
        chargeId: target.chargeId,
        source: "job",
        dedupKey: key,
        type: "email_sent",
        safeFields: { kind: target.kind },
      },
    ],
    skipDuplicates: true,
  });
  return true;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Cobrança recém-criada não recebe aviso: o titular ainda está na tela. */
const GRACE_MS = 60 * 60 * 1000;

/** Mesmo dia no calendário de São Paulo (vencimento "hoje"). */
function sameSaoPauloDay(a: Date, b: Date): boolean {
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  return fmt(a) === fmt(b);
}

export interface BillingNoticeSummary {
  sent: number;
  skipped: number;
  failures: number;
}

/**
 * Varre o que precisa de aviso e envia o que ainda não foi enviado. Seguro de
 * repetir (job de hora em hora, e logo depois de um pagamento). `subscriptionId`
 * restringe a uma assinatura. Nunca lança.
 */
export async function runBillingNotices(
  db: PrismaClient,
  options: { now?: Date; subscriptionId?: string; limit?: number } = {},
): Promise<BillingNoticeSummary> {
  const now = options.now ?? new Date();
  const limit = options.limit ?? 200;
  const summary: BillingNoticeSummary = { sent: 0, skipped: 0, failures: 0 };
  const scope = options.subscriptionId
    ? { subscriptionId: options.subscriptionId }
    : {};
  const targets: Target[] = [];

  try {
    // 1) cobranças abertas: gerada (renovação), lembrete 5 dias e vencimento
    const open = await db.saasCharge.findMany({
      where: {
        status: "open",
        ...scope,
        subscription: {
          status: { in: ["pending_payment", "active", "past_due"] },
        },
      },
      select: {
        id: true,
        subscriptionId: true,
        periodStart: true,
        dueAt: true,
        createdAt: true,
        subscription: { select: { paymentMethod: true } },
      },
      orderBy: { dueAt: "asc" },
      take: limit,
    });
    for (const charge of open) {
      const base = {
        chargeId: charge.id,
        subscriptionId: charge.subscriptionId,
      };
      const manual = charge.subscription.paymentMethod !== "credit_card";
      const settled = now.getTime() - charge.createdAt.getTime() > GRACE_MS;
      const earlier = await db.saasCharge.count({
        where: {
          subscriptionId: charge.subscriptionId,
          periodStart: { lt: charge.periodStart },
        },
      });
      if (earlier > 0) {
        targets.push({ ...base, kind: "charge_created", entityId: charge.id });
      }
      if (!manual || !settled) continue;
      const untilDue = charge.dueAt.getTime() - now.getTime();
      if (sameSaoPauloDay(charge.dueAt, now)) {
        targets.push({ ...base, kind: "due_today", entityId: charge.id });
      } else if (untilDue > 0 && untilDue <= 5 * DAY_MS) {
        targets.push({
          ...base,
          kind: "renewal_reminder",
          entityId: charge.id,
        });
      }
    }

    // 2) pagamentos confirmados nos últimos 7 dias
    const paid = await db.saasCharge.findMany({
      where: {
        status: "paid",
        paidAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
        ...scope,
      },
      select: { id: true, subscriptionId: true },
      take: limit,
    });
    for (const charge of paid) {
      targets.push({
        kind: "payment_confirmed",
        entityId: charge.id,
        chargeId: charge.id,
        subscriptionId: charge.subscriptionId,
      });
    }

    // 3) tentativas que falharam (recusa, Pix vencido) numa cobrança ainda aberta.
    // Trocar de forma de pagamento não é falha.
    const failed = await db.saasPaymentAttempt.findMany({
      where: {
        status: { in: ["rejected", "expired", "cancelled"] },
        updatedAt: { gte: new Date(now.getTime() - 3 * DAY_MS) },
        charge: { status: "open" },
        OR: [
          { failureCode: null },
          { failureCode: { notIn: ["method_changed", "link_expired"] } },
        ],
        ...scope,
      },
      select: { id: true, chargeId: true, subscriptionId: true },
      take: limit,
    });
    for (const attempt of failed) {
      targets.push({
        kind: "payment_failed",
        entityId: attempt.id,
        chargeId: attempt.chargeId,
        subscriptionId: attempt.subscriptionId,
      });
    }

    const offers: OfferCache = new Map();
    for (const target of targets) {
      try {
        if (await deliver(db, target, offers)) summary.sent += 1;
        else summary.skipped += 1;
      } catch {
        summary.failures += 1;
      }
    }
  } catch {
    summary.failures += 1;
  }
  return summary;
}

/** Dispara sem esperar, depois de um pagamento (webhook, conciliação). */
export function notifyBillingAfterChange(
  db: PrismaClient,
  subscriptionId: string,
): void {
  // Só com o Mercado Pago de verdade (`sandbox` ou `live`): o provedor
  // simulado e o modo desligado nunca mandam e-mail.
  if (!isMercadoPagoMode(resolveSaasBillingMode())) return;
  void runBillingNotices(db, { subscriptionId });
  // Feature-035: o mesmo gatilho avisa a equipe (sino/e-mail opcional).
  void runSaasBusinessNotices(db, { subscriptionId });
}
