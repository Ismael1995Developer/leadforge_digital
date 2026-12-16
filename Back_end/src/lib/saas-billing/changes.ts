/**
 * Mudança de plano (D21) e complementos (D26) — Feature-015.5.
 *
 * Regras que valem para tudo aqui:
 * - A mudança só vale no PRÓXIMO período (o que vem depois do pago até
 *   `currentPeriodEnd`). Nada recalcula cobrança ou direito do período vigente
 *   e não há proporcionalidade. Única exceção (Feature-042.3b): extra marcado
 *   `immediate` na oferta vale já, com a parte proporcional cobrada à parte
 *   num pedido avulso (`SaasServiceOrder.addonId`); a cobrança do período
 *   vigente segue intocada e a parte recorrente entra na renovação.
 * - Feature-042.3a: o mesmo extra pode ter várias unidades (até `maxUnits`),
 *   cada uma uma linha de `SaasSubscriptionAddon` com `unit`.
 * - Pedido é registrado (quem, quando, versão, cotação, período) em
 *   `SaasSubscriptionChange`, que só avança de status e nunca se apaga.
 * - Direito do destino (pacote ou complemento) só chega quando a cobrança do
 *   próximo período, que traz o novo pacote ou a linha do complemento, é paga:
 *   `settleChangesOnPayment` roda dentro da confirmação do pagamento.
 * - Depois que a cobrança do próximo período existe (aberta), o preço dela está
 *   congelado: a mudança fica travada (`CHANGE_LOCKED`) até ela ser paga.
 * - Tudo roda em transação do chamador, sob o lock da assinatura.
 *
 * Não chama provedor, não cria Invoice/Payment e não concede direito.
 */

import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { parseOfferSnapshot } from "../saas-catalog/publication";
import { assertAddonOnSale, priceAddonLine, priceCharge } from "./pricing";
import { applySubscriptionEvent, lockSubscription } from "./repository";
import { applyTransitionIfDue } from "./version-apply";
import { assertCompatibleWithLiveTransition } from "./version-transition";
import { SaasBillingError, type SaasPricedPackageCode } from "./types";
import { ADDON_PRORATION_SERVICE_KEY } from "../saas-catalog/types";

type Tx = Prisma.TransactionClient;

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const LIVE_ADDON = ["scheduled", "active", "removal_scheduled"] as const;

/**
 * Unidades vivas de um complemento (042.3a) e recusa quando ele já está no
 * máximo. Usada dentro da transação, com a trava da assinatura, E na
 * conferência da cotação (Bug-037): o segundo clique de uma contratação
 * simultânea recebe sempre `ADDON_ALREADY_CONTRACTED`, nunca "cotação não
 * confere" por a renovação já incluir o complemento do primeiro.
 */
export async function liveAddonUnits(
  db: Pick<Tx, "saasSubscriptionAddon">,
  input: {
    organizationId: string;
    productId: string;
    addonKey: string;
    maxUnits: number;
  },
): Promise<number[]> {
  const live = await db.saasSubscriptionAddon.findMany({
    where: {
      organizationId: input.organizationId,
      productId: input.productId,
      addonKey: input.addonKey,
      status: { in: [...LIVE_ADDON] },
    },
    select: { unit: true },
  });
  if (live.length >= input.maxUnits) {
    throw new SaasBillingError(
      "ADDON_ALREADY_CONTRACTED",
      input.maxUnits > 1
        ? `o complemento já está contratado no máximo (${input.maxUnits})`
        : "o complemento já está contratado ou agendado",
    );
  }
  return live.map((row) => row.unit);
}

interface ChangeInput {
  subscriptionId: string;
  organizationId: string;
  actorUserId: string;
  /** Chave que o titular repete no duplo clique. */
  requestKey: string;
  now: Date;
}

interface CommercialInput extends ChangeInput {
  /** Hash da cotação aceita (já conferido contra o servidor). */
  consentQuoteHash: string;
  consentMeta?: Record<string, string>;
}

export interface ChangeResult {
  created: boolean;
  changeId: string;
  /** 042.3b: pedido avulso da parte proporcional, a pagar agora. */
  paymentOrderId?: string | null;
}

type KeyInput = Pick<
  ChangeInput,
  "organizationId" | "subscriptionId" | "requestKey"
>;

/** Operações do registro: `plan`, `plan-cancel`, `addon-add`, `addon-remove`. */
export function changeIdempotencyKey(
  input: KeyInput,
  operation: "plan" | "plan-cancel" | "addon-add" | "addon-remove",
  target: string,
): string {
  return sha256(
    `saas-change:${input.organizationId}:${input.subscriptionId}:${operation}:${target}:${input.requestKey}`,
  );
}

const changeKey = changeIdempotencyKey;

/**
 * Pedido já registrado com esta chave, lido sem escrever nada. A API consulta
 * isto antes de validar a cotação: repetir um pedido concluído devolve o
 * resultado original mesmo com a cotação vencida ou o período já renovado.
 */
export async function findRecordedChange(
  db: Pick<Tx, "saasSubscriptionChange">,
  input: KeyInput,
  operation: "plan" | "plan-cancel" | "addon-add" | "addon-remove",
  target: string,
) {
  return db.saasSubscriptionChange.findUnique({
    where: { idempotencyKey: changeIdempotencyKey(input, operation, target) },
  });
}

async function loadChangeable(tx: Tx, input: ChangeInput) {
  await lockSubscription(tx, input.subscriptionId);
  // Vigência vencida e paga: troca a versão antes de olhar o que muda (D32).
  await applyTransitionIfDue(tx, {
    subscriptionId: input.subscriptionId,
    now: input.now,
    source: "customer",
  });
  // Com a cobrança de destino emitida, o próximo preço já está decidido pela
  // transição: mudar plano ou complemento agora o contradiria.
  if (
    (await tx.saasVersionTransition.count({
      where: {
        subscriptionId: input.subscriptionId,
        status: "scheduled",
        chargeId: { not: null },
      },
    })) > 0
  ) {
    throw new SaasBillingError(
      "CHANGE_LOCKED",
      "há uma troca de versão em andamento; a mudança só pode ser pedida depois dela",
    );
  }
  const sub = await tx.saasSubscription.findFirst({
    where: { id: input.subscriptionId, organizationId: input.organizationId },
    include: { offerVersion: true },
  });
  if (!sub) {
    throw new SaasBillingError(
      "SUBSCRIPTION_NOT_FOUND",
      "assinatura inexistente",
    );
  }
  if (sub.status !== "active" || !sub.currentPeriodEnd) {
    throw new SaasBillingError(
      "CHANGE_NOT_ALLOWED",
      "só uma assinatura ativa e paga pode mudar de plano ou de complemento",
    );
  }
  // Período vencido (o job ainda não processou): não há "próximo período" a pedir.
  if (input.now.getTime() >= sub.currentPeriodEnd.getTime()) {
    throw new SaasBillingError(
      "CHANGE_NOT_ALLOWED",
      "o período pago terminou; regularize o pagamento antes de mudar",
    );
  }
  // A cobrança do próximo período já existe: o preço dela está congelado.
  const open = await tx.saasCharge.count({
    where: { subscriptionId: sub.id, status: "open" },
  });
  if (open > 0) {
    throw new SaasBillingError(
      "CHANGE_LOCKED",
      "a renovação já foi cobrada; a mudança só pode ser pedida depois do pagamento",
    );
  }
  return { ...sub, currentPeriodEnd: sub.currentPeriodEnd };
}

function replayOrConflict(
  existing: {
    id: string;
    kind: string;
    toPackage: string | null;
    addonKey: string | null;
    consentQuoteHash: string | null;
  },
  expected: {
    kind: string;
    toPackage?: string | null;
    addonKey?: string | null;
    consentQuoteHash?: string | null;
  },
): ChangeResult {
  if (
    existing.kind !== expected.kind ||
    existing.toPackage !== (expected.toPackage ?? null) ||
    existing.addonKey !== (expected.addonKey ?? null) ||
    (expected.consentQuoteHash !== undefined &&
      existing.consentQuoteHash !== expected.consentQuoteHash)
  ) {
    throw new SaasBillingError(
      "IDEMPOTENCY_CONFLICT",
      "a mesma chave foi usada com outro pedido",
    );
  }
  return { created: false, changeId: existing.id };
}

/** Complementos vivos da assinatura (ainda cobrados no próximo período). */
async function chargedAddonKeys(tx: Tx, subscriptionId: string) {
  const rows = await tx.saasSubscriptionAddon.findMany({
    where: { subscriptionId, status: { in: ["scheduled", "active"] } },
    select: { addonKey: true },
  });
  return rows.map((row) => row.addonKey);
}

// ---------------------------------------------------------------------------
// Plano
// ---------------------------------------------------------------------------

export async function schedulePlanChange(
  tx: Tx,
  input: CommercialInput & { toPackage: SaasPricedPackageCode },
): Promise<ChangeResult> {
  await lockSubscription(tx, input.subscriptionId);
  const key = changeKey(input, "plan", input.toPackage);
  const existing = await tx.saasSubscriptionChange.findUnique({
    where: { idempotencyKey: key },
  });
  if (existing) {
    return replayOrConflict(existing, {
      kind: "plan_change",
      toPackage: input.toPackage,
      consentQuoteHash: input.consentQuoteHash,
    });
  }

  const sub = await loadChangeable(tx, input);
  const snapshot = parseOfferSnapshot(sub.offerVersion.snapshot);
  if (input.toPackage === sub.packageCode) {
    throw new SaasBillingError("NO_CHANGE", "o plano pedido já é o vigente");
  }
  // O destino precisa ter preço no ciclo da assinatura.
  priceCharge(snapshot, input.toPackage, sub.billingCycle);
  // E a transição de versão pendente, se houver, também precisa comportá-lo.
  await assertCompatibleWithLiveTransition(tx, {
    organizationId: sub.organizationId,
    productId: sub.productId,
    billingCycle: sub.billingCycle,
    packageCode: input.toPackage,
    now: input.now,
  });
  // Complemento incompatível com o destino precisa sair antes (explícito).
  const incompatible: string[] = [];
  for (const addonKey of await chargedAddonKeys(tx, sub.id)) {
    try {
      priceAddonLine(snapshot, addonKey, input.toPackage, sub.billingCycle);
    } catch (error) {
      if (error instanceof SaasBillingError) incompatible.push(addonKey);
      else throw error;
    }
  }
  if (incompatible.length > 0) {
    throw new SaasBillingError(
      "ADDON_INCOMPATIBLE",
      `remova antes: ${incompatible.join(", ")}`,
    );
  }

  const changeId = randomUUID();
  const previous = await tx.saasSubscriptionChange.findFirst({
    where: { subscriptionId: sub.id, kind: "plan_change", status: "scheduled" },
  });
  if (previous) {
    // Nova mudança antes da renovação substitui a anterior, com histórico.
    await tx.saasSubscriptionChange.update({
      where: { id: previous.id },
      data: {
        status: "superseded",
        resolvedAt: input.now,
        supersededById: changeId,
      },
    });
  }
  const result = await applySubscriptionEvent(tx, {
    subscriptionId: sub.id,
    event: { type: "PLAN_CHANGE_SCHEDULED", to: input.toPackage },
    now: input.now,
    source: "customer",
    dedupKey: `customer:plan-change:${key}`,
    actorUserId: input.actorUserId,
  });
  if (result.outcome !== "applied") {
    throw new SaasBillingError(
      result.outcome === "rejected" && result.reason === "already_scheduled"
        ? "CHANGE_ALREADY_SCHEDULED"
        : "CHANGE_NOT_ALLOWED",
      "a mudança de plano não pôde ser agendada",
    );
  }
  await tx.saasSubscriptionChange.create({
    data: {
      id: changeId,
      subscriptionId: sub.id,
      organizationId: sub.organizationId,
      offerVersionId: sub.offerVersionId,
      kind: "plan_change",
      fromPackage: sub.packageCode,
      toPackage: input.toPackage,
      requestedByUserId: input.actorUserId,
      requestedAt: input.now,
      effectivePeriodStart: sub.currentPeriodEnd,
      consentQuoteHash: input.consentQuoteHash,
      consentMeta: input.consentMeta ?? {},
      idempotencyKey: key,
    },
  });
  return { created: true, changeId };
}

/** Desfaz o agendamento (o plano vigente segue). Fica no histórico. */
export async function cancelPlanChange(
  tx: Tx,
  input: ChangeInput,
): Promise<ChangeResult> {
  await lockSubscription(tx, input.subscriptionId);
  const key = changeKey(input, "plan-cancel", "-");
  const existing = await tx.saasSubscriptionChange.findUnique({
    where: { idempotencyKey: key },
  });
  if (existing)
    return replayOrConflict(existing, {
      kind: "plan_change_cancel",
      toPackage: existing.toPackage,
    });

  const sub = await loadChangeable(tx, input);
  const pending = sub.pendingPackageCode;
  if (!pending) {
    throw new SaasBillingError("NO_CHANGE", "não há mudança de plano agendada");
  }
  // Voltar ao pacote vigente: o que só cabia no agendado precisa sair antes,
  // senão a renovação não consegue ser cobrada. Falha antes de qualquer escrita.
  const snapshot = parseOfferSnapshot(sub.offerVersion.snapshot);
  const stranded: string[] = [];
  for (const addonKey of await chargedAddonKeys(tx, sub.id)) {
    try {
      priceAddonLine(snapshot, addonKey, sub.packageCode, sub.billingCycle);
    } catch (error) {
      if (error instanceof SaasBillingError) stranded.push(addonKey);
      else throw error;
    }
  }
  if (stranded.length > 0) {
    throw new SaasBillingError(
      "ADDON_INCOMPATIBLE",
      `remova antes: ${stranded.join(", ")}`,
    );
  }
  const scheduled = await tx.saasSubscriptionChange.findFirst({
    where: { subscriptionId: sub.id, kind: "plan_change", status: "scheduled" },
  });
  const result = await applySubscriptionEvent(tx, {
    subscriptionId: sub.id,
    event: { type: "PLAN_CHANGE_CLEARED" },
    now: input.now,
    source: "customer",
    dedupKey: `customer:plan-cancel:${key}`,
    actorUserId: input.actorUserId,
  });
  if (result.outcome !== "applied") {
    throw new SaasBillingError("CHANGE_NOT_ALLOWED", "nada a desfazer");
  }
  if (scheduled) {
    await tx.saasSubscriptionChange.update({
      where: { id: scheduled.id },
      data: { status: "cancelled", resolvedAt: input.now },
    });
  }
  const changeId = randomUUID();
  await tx.saasSubscriptionChange.create({
    data: {
      id: changeId,
      subscriptionId: sub.id,
      organizationId: sub.organizationId,
      offerVersionId: sub.offerVersionId,
      kind: "plan_change_cancel",
      status: "applied",
      fromPackage: sub.packageCode,
      toPackage: pending,
      requestedByUserId: input.actorUserId,
      requestedAt: input.now,
      effectivePeriodStart: sub.currentPeriodEnd,
      resolvedAt: input.now,
      idempotencyKey: key,
    },
  });
  return { created: true, changeId };
}

// ---------------------------------------------------------------------------
// Complementos
// ---------------------------------------------------------------------------

/**
 * Contrata uma unidade do complemento (042.3a: até `maxUnits` da oferta).
 *
 * - Sem `immediateCents`: a unidade começa no próximo período e entra na
 *   cobrança de renovação (D26, como sempre).
 * - Com `immediateCents` (042.3b, valor da cotação aceita): a unidade começa no
 *   período vigente e nasce com um pedido avulso da parte proporcional; só
 *   vira direito quando o pedido for pago (o banco confere). A parte
 *   recorrente entra na renovação seguinte, como qualquer unidade.
 */
export async function scheduleAddon(
  tx: Tx,
  input: CommercialInput & {
    addonKey: string;
    /** 042.3b: parte proporcional cotada; `null` = só na renovação. */
    immediateCents?: number | null;
  },
): Promise<ChangeResult> {
  await lockSubscription(tx, input.subscriptionId);
  const key = changeKey(input, "addon-add", input.addonKey);
  const existing = await tx.saasSubscriptionChange.findUnique({
    where: { idempotencyKey: key },
  });
  if (existing) {
    const result = replayOrConflict(existing, {
      kind: "addon_add",
      addonKey: input.addonKey,
      consentQuoteHash: input.consentQuoteHash,
    });
    return {
      ...result,
      paymentOrderId: await prorationOrderOf(tx, existing.id),
    };
  }

  const sub = await loadChangeable(tx, input);
  const snapshot = parseOfferSnapshot(sub.offerVersion.snapshot);
  // Vale para o pacote que estará em vigor no próximo período.
  const effectivePackage = sub.pendingPackageCode ?? sub.packageCode;
  assertAddonOnSale(snapshot, input.addonKey);
  const line = priceAddonLine(
    snapshot,
    input.addonKey,
    effectivePackage,
    sub.billingCycle,
  );
  await assertCompatibleWithLiveTransition(tx, {
    organizationId: sub.organizationId,
    productId: sub.productId,
    billingCycle: sub.billingCycle,
    packageCode: effectivePackage,
    addonKey: input.addonKey,
    now: input.now,
  });
  // 042.3a: unidades vivas desta chave e a próxima livre, até o máximo.
  const used = new Set(
    await liveAddonUnits(tx, {
      organizationId: sub.organizationId,
      productId: sub.productId,
      addonKey: input.addonKey,
      maxUnits: snapshot.pricing?.addons?.[input.addonKey]?.maxUnits ?? 1,
    }),
  );
  let unit = 1;
  while (used.has(unit)) unit += 1;

  // 042.3b: ativação imediata só com a parte proporcional da cotação aceita,
  // período vigente conhecido e o extra cabendo no pacote VIGENTE também.
  const immediateCents = input.immediateCents ?? null;
  const immediate = immediateCents !== null;
  if (immediate) {
    if (!sub.currentPeriodStart) {
      throw new SaasBillingError(
        "CHANGE_NOT_ALLOWED",
        "período vigente desconhecido para a cobrança proporcional",
      );
    }
    priceAddonLine(snapshot, input.addonKey, sub.packageCode, sub.billingCycle);
  }

  const changeId = randomUUID();
  await tx.saasSubscriptionChange.create({
    data: {
      id: changeId,
      subscriptionId: sub.id,
      organizationId: sub.organizationId,
      offerVersionId: sub.offerVersionId,
      kind: "addon_add",
      addonKey: input.addonKey,
      requestedByUserId: input.actorUserId,
      requestedAt: input.now,
      effectivePeriodStart: sub.currentPeriodEnd,
      consentQuoteHash: input.consentQuoteHash,
      consentMeta: input.consentMeta ?? {},
      idempotencyKey: key,
    },
  });
  const addon = await tx.saasSubscriptionAddon.create({
    data: {
      subscriptionId: sub.id,
      organizationId: sub.organizationId,
      productId: sub.productId,
      offerVersionId: sub.offerVersionId,
      addonKey: input.addonKey,
      unit,
      activation: immediate ? "immediate" : "renewal",
      effectiveFromPeriodStart: immediate
        ? sub.currentPeriodStart!
        : sub.currentPeriodEnd,
      changeId,
    },
  });
  let paymentOrderId: string | null = null;
  if (immediate) {
    const label =
      snapshot.pricing?.addons?.[input.addonKey]?.label ?? input.addonKey;
    const order = await tx.saasServiceOrder.create({
      data: {
        organizationId: sub.organizationId,
        productId: sub.productId,
        offerVersionId: sub.offerVersionId,
        serviceKey: ADDON_PRORATION_SERVICE_KEY,
        label: `${label} — proporcional até ${dateLabel(sub.currentPeriodEnd)}`,
        amountCents: immediateCents,
        requestedByUserId: input.actorUserId,
        idempotencyKey: `${sub.organizationId}:addon-unit:${addon.id}`,
        addonId: addon.id,
      },
    });
    paymentOrderId = order.id;
  }
  await tx.saasBillingEvent.create({
    data: {
      subscriptionId: sub.id,
      source: "customer",
      dedupKey: `customer:addon-add:${key}`,
      type: "addon_scheduled",
      actorUserId: input.actorUserId,
      safeFields: {
        addonKey: input.addonKey,
        unit,
        amountCents: line.amountCents,
        effectivePeriodStart: sub.currentPeriodEnd.toISOString(),
        ...(immediate
          ? { immediateCents, paymentOrderId: paymentOrderId ?? "" }
          : {}),
      },
    },
  });
  return { created: true, changeId, paymentOrderId };
}

/** 042.3b: pedido proporcional da unidade contratada por esta mudança. */
async function prorationOrderOf(
  tx: Tx,
  changeId: string,
): Promise<string | null> {
  const addon = await tx.saasSubscriptionAddon.findFirst({
    where: { changeId },
    select: { prorationOrder: { select: { id: true } } },
  });
  return addon?.prorationOrder?.id ?? null;
}

/** DD/MM/AAAA no fuso de São Paulo, para o nome do pedido. */
function dateLabel(date: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

/**
 * Tira uma unidade do complemento (042.3a). Primeiro a que ainda não começou
 * (cancelada, sem cobrança; a imediata leva junto o pedido aberto); senão a
 * ativa de número mais alto, que segue até o fim do período pago e sai da
 * próxima cobrança.
 */
export async function scheduleAddonRemoval(
  tx: Tx,
  input: ChangeInput & { addonKey: string },
): Promise<ChangeResult> {
  await lockSubscription(tx, input.subscriptionId);
  const key = changeKey(input, "addon-remove", input.addonKey);
  const existing = await tx.saasSubscriptionChange.findUnique({
    where: { idempotencyKey: key },
  });
  if (existing) {
    return replayOrConflict(existing, {
      kind: "addon_remove",
      addonKey: input.addonKey,
    });
  }

  const sub = await loadChangeable(tx, input);
  const live = await tx.saasSubscriptionAddon.findMany({
    where: {
      subscriptionId: sub.id,
      addonKey: input.addonKey,
      status: { in: [...LIVE_ADDON] },
    },
    orderBy: { unit: "desc" },
  });
  if (live.length === 0) {
    throw new SaasBillingError(
      "ADDON_NOT_CONTRACTED",
      "o complemento não está contratado",
    );
  }
  const addon =
    live.find((row) => row.status === "scheduled") ??
    live.find((row) => row.status === "active");
  if (!addon) {
    throw new SaasBillingError(
      "CHANGE_ALREADY_SCHEDULED",
      "a remoção já está agendada",
    );
  }

  if (addon.status === "scheduled") {
    // Ainda não começou nem foi cobrado: a contratação é cancelada (a
    // imediata leva junto o pedido proporcional ainda aberto).
    if (addon.activation === "immediate") {
      await tx.saasServiceOrder.updateMany({
        where: { addonId: addon.id, status: "open" },
        data: { status: "cancelled", cancelledAt: input.now },
      });
    }
    await tx.saasSubscriptionAddon.update({
      where: { id: addon.id },
      data: { status: "cancelled" },
    });
    await tx.saasSubscriptionChange.update({
      where: { id: addon.changeId },
      data: { status: "cancelled", resolvedAt: input.now },
    });
    // O cancelamento fica registrado com a chave: repetir devolve este resultado.
    const cancelId = randomUUID();
    await tx.saasSubscriptionChange.create({
      data: {
        id: cancelId,
        subscriptionId: sub.id,
        organizationId: sub.organizationId,
        offerVersionId: sub.offerVersionId,
        kind: "addon_remove",
        status: "applied",
        addonKey: input.addonKey,
        requestedByUserId: input.actorUserId,
        requestedAt: input.now,
        effectivePeriodStart: sub.currentPeriodEnd,
        resolvedAt: input.now,
        consentMeta: { cancelledChangeId: addon.changeId },
        idempotencyKey: key,
      },
    });
    await tx.saasBillingEvent.create({
      data: {
        subscriptionId: sub.id,
        source: "customer",
        dedupKey: `customer:addon-cancel:${key}`,
        type: "addon_schedule_cancelled",
        actorUserId: input.actorUserId,
        safeFields: { addonKey: input.addonKey, unit: addon.unit },
      },
    });
    return { created: true, changeId: cancelId };
  }

  // Ativo: segue valendo até o fim do período pago; sai da próxima cobrança.
  const changeId = randomUUID();
  await tx.saasSubscriptionChange.create({
    data: {
      id: changeId,
      subscriptionId: sub.id,
      organizationId: sub.organizationId,
      offerVersionId: sub.offerVersionId,
      kind: "addon_remove",
      addonKey: input.addonKey,
      requestedByUserId: input.actorUserId,
      requestedAt: input.now,
      effectivePeriodStart: sub.currentPeriodEnd,
      idempotencyKey: key,
    },
  });
  await tx.saasSubscriptionAddon.update({
    where: { id: addon.id },
    data: { status: "removal_scheduled" },
  });
  await tx.saasBillingEvent.create({
    data: {
      subscriptionId: sub.id,
      source: "customer",
      dedupKey: `customer:addon-remove:${key}`,
      type: "addon_removal_scheduled",
      actorUserId: input.actorUserId,
      safeFields: {
        addonKey: input.addonKey,
        unit: addon.unit,
        effectivePeriodStart: sub.currentPeriodEnd.toISOString(),
      },
    },
  });
  return { created: true, changeId };
}
