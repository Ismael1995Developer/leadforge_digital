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
import { ensureReceipt, renderStoredReceiptPdf } from "./receipt";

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
  /** Feature-060: detalhes do pagamento confirmado (só `payment_confirmed`). */
  confirmation?: PaymentConfirmationDetails | null;
}

/**
 * Feature-060: o que o e-mail de pagamento confirmado traz além do resumo.
 * Vem do recibo emitido (snapshot), nunca de dado de cartão ou do provedor.
 */
export interface PaymentConfirmationDetails {
  receiptNumber: string;
  organizationName: string;
  holderName: string;
  paidAt: Date;
  periodStart: Date;
  periodEnd: Date;
  /** Referência da transação no provedor (id do pagamento), se houver. */
  reference: string | null;
  grossCents: number;
  discountCents: number;
  creditCents: number;
  supportEmail: string;
  /** Há PDF do recibo anexado a esta mensagem. */
  attached: boolean;
}

function confirmationLines(d: PaymentConfirmationDetails): string[] {
  const out = [
    `Cliente: ${d.organizationName}`,
    `Data do pagamento: ${day(d.paidAt)}`,
    `Período de referência: ${day(d.periodStart)} a ${day(d.periodEnd)}`,
  ];
  if (d.discountCents + d.creditCents > 0) {
    out.push(
      `Valor do plano: ${brl(d.grossCents)}; descontos: ${brl(d.discountCents)}; créditos: ${brl(d.creditCents)}`,
    );
  }
  if (d.reference) out.push(`Transação: ${d.reference}`);
  out.push(
    `Recibo nº ${d.receiptNumber}${d.attached ? " (PDF em anexo)" : ""}`,
  );
  out.push("Situação: Pago");
  if (d.supportEmail) out.push(`Dúvidas? Fale com ${d.supportEmail}.`);
  return out;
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
        ...(ctx.confirmation ? confirmationLines(ctx.confirmation) : []),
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
  const c = ctx.kind === "payment_confirmed" ? ctx.confirmation : null;
  if (c) {
    rows.unshift(["Cliente", escapeHtml(c.organizationName)]);
    rows.push(["Data do pagamento", escapeHtml(day(c.paidAt))]);
    rows.push([
      "Período de referência",
      escapeHtml(`${day(c.periodStart)} a ${day(c.periodEnd)}`),
    ]);
    if (c.discountCents + c.creditCents > 0) {
      rows.push(["Valor do plano", escapeHtml(brl(c.grossCents))]);
      if (c.discountCents > 0) {
        rows.push(["Desconto", escapeHtml(`− ${brl(c.discountCents)}`)]);
      }
      if (c.creditCents > 0) {
        rows.push(["Crédito aplicado", escapeHtml(`− ${brl(c.creditCents)}`)]);
      }
    }
    if (c.reference) rows.push(["Transação", escapeHtml(c.reference)]);
    rows.push(["Situação", "Pago"]);
    rows.push([
      "Recibo",
      escapeHtml(`nº ${c.receiptNumber}${c.attached ? " (PDF em anexo)" : ""}`),
    ]);
  }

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
    ...(c?.supportEmail
      ? [
          brandedParagraph(
            escapeHtml(
              `Dúvidas sobre este pagamento? Fale com ${c.supportEmail}.`,
            ),
          ),
        ]
      : []),
    brandedButton(
      theme,
      ctx.link,
      c ? "Ver meus pagamentos e recibos" : BUTTON[ctx.kind],
    ),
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

/** Tentativas de envio por aviso (Feature-060): depois disso, só reenvio do Master. */
export const MAX_SEND_ATTEMPTS = 8;
/** Reserva sem desfecho há mais que isto = processo que caiu; libera a próxima. */
const STALE_ATTEMPT_MS = 10 * 60 * 1000;

const attemptKey = (kind: BillingMailKind, id: string, n: number) =>
  `mail-try:${kind}:${id}:${n}`;
const failureKey = (kind: BillingMailKind, id: string, n: number) =>
  `mail-fail:${kind}:${id}:${n}`;

/**
 * Reserva ATÓMICA da próxima tentativa (Feature-060). O envio antes só gravava
 * depois de enviar; webhook, atualização e os dois jobs em paralelo mandavam o
 * mesmo aviso duas vezes. Agora quem insere primeiro a linha `mail-try:…:n`
 * (chave única) envia; os outros desistem. Devolve o número da tentativa ou
 * `null` (já enviado, em andamento, ou tentativas esgotadas).
 */
async function reserveAttempt(
  db: PrismaClient,
  target: Target,
): Promise<number | null> {
  const prefix = `mail-try:${target.kind}:${target.entityId}:`;
  const failPrefix = `mail-fail:${target.kind}:${target.entityId}:`;
  const rows = await db.saasBillingEvent.findMany({
    where: {
      chargeId: target.chargeId,
      OR: [
        { dedupKey: { startsWith: prefix } },
        { dedupKey: { startsWith: failPrefix } },
      ],
    },
    select: { dedupKey: true, createdAt: true },
  });
  const tries = rows
    .filter((r) => r.dedupKey.startsWith(prefix))
    .map((r) => ({
      n: Number(r.dedupKey.slice(prefix.length)),
      at: r.createdAt,
    }));
  const failed = new Set(
    rows
      .filter((r) => r.dedupKey.startsWith(failPrefix))
      .map((r) => Number(r.dedupKey.slice(failPrefix.length))),
  );
  const last = tries.reduce<{ n: number; at: Date } | null>(
    (acc, t) => (!acc || t.n > acc.n ? t : acc),
    null,
  );
  if (
    last &&
    !failed.has(last.n) &&
    // Relógio real: `createdAt` é do banco, e `now` do job pode ser injetado.
    Date.now() - last.at.getTime() < STALE_ATTEMPT_MS
  ) {
    return null; // outro processo está enviando agora
  }
  const n = (last?.n ?? 0) + 1;
  if (n > MAX_SEND_ATTEMPTS) return null;
  const created = await db.saasBillingEvent.createMany({
    data: [
      {
        subscriptionId: target.subscriptionId,
        chargeId: target.chargeId,
        source: "job",
        dedupKey: attemptKey(target.kind, target.entityId, n),
        type: "email_attempt",
        safeFields: { kind: target.kind, attempt: n },
      },
    ],
    skipDuplicates: true,
  });
  return created.count === 1 ? n : null;
}

/** Recibo e PDF do pagamento confirmado (só LegisPro). Nunca lança. */
async function loadConfirmation(
  db: PrismaClient,
  chargeId: string,
  productKey: string,
): Promise<{
  details: PaymentConfirmationDetails;
  pdf: Uint8Array | null;
} | null> {
  if (productKey !== LEGISPRO_PRODUCT_KEY) return null;
  try {
    const receipt = await ensureReceipt(db, chargeId);
    let pdf: Uint8Array | null = null;
    try {
      pdf = await renderStoredReceiptPdf(db, receipt);
    } catch {
      pdf = null; // o e-mail sai mesmo sem o PDF; o Master reenvia depois
    }
    const s = receipt.snapshot;
    return {
      pdf,
      details: {
        receiptNumber: receipt.number,
        organizationName: s.payer.organizationName,
        holderName: s.payer.holderName,
        paidAt: new Date(s.paidAt),
        periodStart: new Date(s.period.start),
        periodEnd: new Date(s.period.end),
        reference: s.transaction.reference,
        grossCents: s.amounts.grossCents,
        discountCents: s.amounts.discountCents,
        creditCents: s.amounts.creditCents,
        supportEmail: s.issuer.email,
        attached: pdf !== null,
      },
    };
  } catch {
    return null; // sem recibo o aviso simples continua valendo
  }
}

async function recordFailure(
  db: PrismaClient,
  target: Target,
  n: number,
): Promise<void> {
  await db.saasBillingEvent.createMany({
    data: [
      {
        subscriptionId: target.subscriptionId,
        chargeId: target.chargeId,
        source: "job",
        dedupKey: failureKey(target.kind, target.entityId, n),
        type: "email_failed",
        // Só o código: o erro do SMTP pode carregar endereço do destinatário.
        safeFields: { kind: target.kind, attempt: n, reason: "send_failed" },
      },
    ],
    skipDuplicates: true,
  });
}

interface SendOutcome {
  ok: boolean;
  attached: boolean;
}

/** Monta e envia o e-mail de uma cobrança. Não grava nada. */
async function composeAndSend(
  db: PrismaClient,
  target: Target,
  offers: OfferCache,
): Promise<SendOutcome | null> {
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
  if (!charge) return null;
  const holder = await db.user.findUnique({
    where: { id: charge.subscription.holderUserId },
    select: { email: true, active: true },
  });
  const base = authorizedEmailOrigin();
  if (!holder?.active || !holder.email || !base) return null;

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
  const confirmed =
    target.kind === "payment_confirmed"
      ? await loadConfirmation(db, target.chargeId, productKey)
      : null;
  const ctx: BillingMailContext = {
    kind: target.kind,
    productKey,
    packageLabel: labels[charge.packageCode] ?? charge.packageCode,
    amountCents: charge.amountCents,
    dueAt: charge.dueAt,
    method: charge.subscription.paymentMethod,
    link: `${base}/conta/plano?produto=${productKey}${confirmed ? "#pagamentos" : ""}`,
    cycle: charge.billingCycle as SaasBillingCycle,
    base,
    upgrade,
    confirmation: confirmed?.details ?? null,
  };
  const result = await sendEmail({
    to: holder.email,
    subject: billingSubject(target.kind, productKey),
    html: billingEmailHtml(ctx),
    text: billingEmailText(ctx),
    senderProfile: "NO_REPLY",
    ...(confirmed?.pdf
      ? {
          attachments: [
            {
              filename: `${confirmed.details.receiptNumber}.pdf`,
              content: Buffer.from(confirmed.pdf),
              contentType: "application/pdf",
            },
          ],
        }
      : {}),
  });
  // `sendEmail` não lança: devolve { success: false }.
  return {
    ok: (result as { success?: boolean }).success !== false,
    attached: Boolean(confirmed?.pdf),
  };
}

async function deliver(
  db: PrismaClient,
  target: Target,
  offers: OfferCache = new Map(),
): Promise<boolean> {
  const key = dedupKey(target.kind, target.entityId);
  if (await alreadySent(db, key)) return false;
  const attempt = await reserveAttempt(db, target);
  if (attempt === null) return false;
  let outcome: SendOutcome | null = null;
  try {
    outcome = await composeAndSend(db, target, offers);
  } catch {
    outcome = { ok: false, attached: false };
  }
  // Sem titular ativo, sem origem pública ou sem cobrança: não há o que enviar
  // nem o que tentar de novo; a reserva fica como registro da tentativa.
  if (outcome === null) return false;
  if (!outcome.ok) {
    await recordFailure(db, target, attempt);
    return false;
  }
  await db.saasBillingEvent.createMany({
    data: [
      {
        subscriptionId: target.subscriptionId,
        chargeId: target.chargeId,
        source: "job",
        dedupKey: key,
        type: "email_sent",
        safeFields: {
          kind: target.kind,
          attempt,
          ...(target.kind === "payment_confirmed"
            ? { attachment: outcome.attached }
            : {}),
        },
      },
    ],
    skipDuplicates: true,
  });
  return true;
}

/**
 * Reenvio administrativo da confirmação de pagamento (Feature-060). Só para
 * cobrança paga do LegisPro; o Master informa o motivo. Cada reenvio é uma
 * linha própria (`mail-resend:…:n`, chave única), então dois cliques no mesmo
 * instante não mandam duas mensagens. Não emite outro recibo.
 */
export async function resendPaymentConfirmation(
  db: PrismaClient,
  input: { chargeId: string; actorUserId: string; reason: string },
): Promise<
  | { outcome: "sent"; attachment: boolean }
  | { outcome: "failed" }
  | { outcome: "not_found" | "not_paid" | "busy" }
> {
  const charge = await db.saasCharge.findUnique({
    where: { id: input.chargeId },
    select: { status: true, paidAt: true, subscriptionId: true },
  });
  if (!charge) return { outcome: "not_found" };
  if (!charge.paidAt || charge.status === "open" || charge.status === "void") {
    return { outcome: "not_paid" };
  }
  const prefix = `mail-resend:payment_confirmed:${input.chargeId}:`;
  const previous = await db.saasBillingEvent.count({
    where: { chargeId: input.chargeId, dedupKey: { startsWith: prefix } },
  });
  const n = previous + 1;
  const reserved = await db.saasBillingEvent.createMany({
    data: [
      {
        subscriptionId: charge.subscriptionId,
        chargeId: input.chargeId,
        source: "admin",
        dedupKey: `${prefix}${n}`,
        type: "email_resend_requested",
        actorUserId: input.actorUserId,
        // O motivo é texto livre do Master, sem dado do cliente.
        safeFields: { attempt: n, reason: input.reason.slice(0, 300) },
      },
    ],
    skipDuplicates: true,
  });
  if (reserved.count === 0) return { outcome: "busy" };

  const target: Target = {
    kind: "payment_confirmed",
    entityId: input.chargeId,
    chargeId: input.chargeId,
    subscriptionId: charge.subscriptionId,
  };
  let outcome: SendOutcome | null = null;
  try {
    outcome = await composeAndSend(db, target, new Map());
  } catch {
    outcome = null;
  }
  const ok = outcome?.ok === true;
  await db.saasBillingEvent.createMany({
    data: [
      {
        subscriptionId: charge.subscriptionId,
        chargeId: input.chargeId,
        source: "admin",
        dedupKey: `mail-resend-result:payment_confirmed:${input.chargeId}:${n}`,
        type: ok ? "email_resent" : "email_resend_failed",
        actorUserId: input.actorUserId,
        safeFields: { attempt: n, attachment: outcome?.attached ?? false },
      },
    ],
    skipDuplicates: true,
  });
  return ok
    ? { outcome: "sent", attachment: outcome!.attached }
    : { outcome: "failed" };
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
