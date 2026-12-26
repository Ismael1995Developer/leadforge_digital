"use client";

import { CancelarAssinatura } from "./CancelarAssinatura";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import type { PublicOffer } from "@backend/lib/saas-catalog/public-offer";
import { AvisoDuasEtapas } from "./AvisoDuasEtapas";
import { FlowExtras } from "./FlowExtras";
import { PixPagamento, type PixInfo } from "./PixPagamento";
import {
  SAAS_PAYMENT_METHOD_LABEL,
  type SaasPaymentMethodCode,
} from "@backend/lib/saas-billing/payment-method";
import { FlowServicos } from "./FlowServicos";
import { SAAS_PACKAGE_LABEL } from "@backend/lib/saas-catalog/labels";
import { nextPollDelay } from "./poll";
import { MASTER_MESSAGE } from "@frontend/components/checkout/checkout-messages";
import {
  ConvenioAviso,
  ConvenioCheckout,
} from "@frontend/components/checkout/Convenio";
import {
  CouponField,
  couponFromLocation,
} from "@frontend/components/checkout/CouponField";
import {
  PayResponse,
  QuoteBody,
  STATUS_TEXT,
  StatusBody,
  SubscriptionView,
  brl,
  day,
  newKey,
  post,
} from "./billing-client";
import type { SaasPackageCode } from "@backend/lib/saas-catalog/types";

/** Feature-076.3: o titular já tinha usado o teste do LegisPro. */
const LEGISPRO_ADDED_WITHOUT_TRIAL =
  "O LegisPro foi adicionado sem teste grátis, porque o teste já foi usado com este e-mail ou esta conta. Escolha um plano para começar a usar.";

/**
 * Contratar o plano pago no Flow (Feature-022.8). O valor é sempre o do
 * servidor (oferta da versão da organização + cotação com hash); o cartão é
 * autorizado no Mercado Pago. Voltar do Mercado Pago NÃO ativa nada: a página
 * pede ao servidor que releia o pagamento e mostra o que ele responder.
 */
export function FlowContratar({
  product = "leadforge_flow",
  initialPackage,
  initialCycle,
}: {
  /** Produto contratado nesta tela (Flow ou Legispro, Feature-029.5). */
  product?: "leadforge_flow" | "erp_juridico";
  /**
   * Plano e ciclo escolhidos no site (Feature-032.3). Só PRÉ-SELECIONAM: pedem
   * a cotação ao servidor, que recalcula o valor. Nada daqui decide preço.
   */
  initialPackage?: SaasPackageCode;
  initialCycle?: "monthly" | "yearly";
} = {}) {
  const PRODUCT = product;
  const [state, setState] = useState<
    "loading" | "unavailable" | "forbidden" | "master" | "error" | "ready"
  >("loading");
  const [offer, setOffer] = useState<PublicOffer | null>(null);
  const planLabel = (code: string) =>
    offer?.packages.find((p) => p.code === code)?.label ??
    SAAS_PACKAGE_LABEL[code as SaasPackageCode] ??
    code;
  const [subs, setSubs] = useState<SubscriptionView[]>([]);
  const [cycle, setCycle] = useState<"monthly" | "yearly">(
    initialCycle ?? "monthly",
  );
  const preselected = useRef(false);
  const [quote, setQuote] = useState<QuoteBody | null>(null);
  const [accepted, setAccepted] = useState(false);
  // Feature-038.3: cupom (da URL ou digitado); o servidor valida e calcula.
  const [couponInput, setCouponInput] = useState("");
  const [couponApplied, setCouponApplied] = useState<string | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  // Feature-078: código de convênio sem adesão: a tela pede os dados.
  const [convenioCode, setConvenioCode] = useState<string | null>(null);
  useEffect(() => {
    const fromUrl = couponFromLocation();
    if (fromUrl) {
      setCouponInput(fromUrl);
      setCouponApplied(fromUrl);
    }
  }, []);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Feature-076.3: aviso neutro (não é erro) depois de adicionar sem teste.
  const [notice, setNotice] = useState<string | null>(null);
  const [refunding, setRefunding] = useState(false);
  const [refundReason, setRefundReason] = useState("");
  const [refundSent, setRefundSent] = useState(false);
  /** Bug-031: o pedido de estorno exige 2FA; a tela leva a ativar. */
  const [refundNeeds2fa, setRefundNeeds2fa] = useState(false);
  const idem = useRef(newKey());
  const [twoFactor, setTwoFactor] = useState(true);
  const [methods, setMethods] = useState<SaasPaymentMethodCode[]>([
    "credit_card",
    "pix",
  ]);
  const [method, setMethod] = useState<SaasPaymentMethodCode>("credit_card");
  // Pix recém-gerado nesta sessão (a cobrança aberta guarda o mesmo, para retomar).
  const [freshPix, setFreshPix] = useState<PixInfo | null>(null);

  const load = useCallback(async () => {
    try {
      const [status, offerRes] = await Promise.all([
        fetch("/api/saas/assinaturas"),
        fetch(`/api/saas/assinaturas/oferta?productKey=${PRODUCT}`),
      ]);
      if (status.status === 404 || offerRes.status === 404) {
        setState("unavailable");
        return;
      }
      if (status.status === 403 || offerRes.status === 403) {
        // Feature-036: a sessão do Master tem mensagem própria (não é "outro
        // titular"): o Master não contrata em nome do cliente.
        const denied = status.status === 403 ? status : offerRes;
        const body = (await denied.json().catch(() => null)) as {
          code?: string;
        } | null;
        setState(body?.code === "ACCOUNT_BLOCKED" ? "master" : "forbidden");
        return;
      }
      if (!status.ok || !offerRes.ok) throw new Error("api");
      const sBody = (await status.json()) as StatusBody;
      const oBody = (await offerRes.json()) as { offer: PublicOffer | null };
      setSubs(sBody.subscriptions.filter((s) => !isFinished(s.status)));
      setTwoFactor(sBody.twoFactorEnabled !== false);
      if (sBody.paymentMethods?.length) setMethods(sBody.paymentMethods);
      setOffer(oBody.offer);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [PRODUCT]);

  useEffect(() => {
    void load();
  }, [load]);

  /** "Adicionar Legispro": o servidor vincula e concede o trial (sem corpo). */
  async function addLegispro() {
    setBusy(true);
    setMessage(null);
    setNotice(null);
    try {
      const res = await fetch("/api/saas/legispro/adicionar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          code?: string;
        } | null;
        // 076.3: teste temporariamente indisponível é aviso, não erro.
        if (body?.code === "TRIAL_UNAVAILABLE" && body.error) {
          setNotice(body.error);
          return;
        }
        setMessage(body?.error ?? "Não foi possível adicionar o Legispro.");
        return;
      }
      const added = (await res.json().catch(() => null)) as {
        trialAlreadyUsed?: boolean;
      } | null;
      if (added?.trialAlreadyUsed) setNotice(LEGISPRO_ADDED_WITHOUT_TRIAL);
      await load();
    } catch {
      setMessage("Não foi possível adicionar o Legispro.");
    } finally {
      setBusy(false);
    }
  }

  const current =
    subs.find((s) => (s.productKey ?? "leadforge_flow") === PRODUCT) ?? null;
  const awaiting = current?.status === "pending_payment";

  // Depois de voltar do Mercado Pago (ou com pagamento pendente): o servidor
  // relê o pagamento; a página só mostra a resposta.
  const refresh = useCallback(async (): Promise<number | null> => {
    if (!current) return null;
    const res = await post<{ subscription: SubscriptionView }>(
      "/api/saas/assinaturas/pagamento/atualizar",
      { subscriptionId: current.id },
    );
    if (res.ok && res.data) {
      setSubs((prev) =>
        prev.map((s) => (s.id === current.id ? res.data!.subscription : s)),
      );
    }
    return res.status === 429 ? (res.retryAfterSeconds ?? null) : null;
  }, [current]);

  // Bug-030: 5 s, crescendo até 30 s, parando aos 10 min; 429 respeita o
  // `Retry-After`. O identificador da assinatura, não o objeto, segura o
  // ciclo (o objeto muda a cada resposta).
  const currentId = current?.id ?? null;
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!awaiting || !currentId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const schedule = (previousMs: number | null, retryAfter: number | null) => {
      const delay = nextPollDelay({
        previousMs,
        elapsedMs: Date.now() - started,
        retryAfterSeconds: retryAfter,
      });
      if (delay === null || cancelled) return;
      timer = setTimeout(async () => {
        const wait = await refreshRef.current();
        schedule(delay, wait);
      }, delay);
    };
    void refreshRef.current().then((wait) => schedule(null, wait));
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [awaiting, currentId]);

  async function askQuote(
    packageCode: SaasPackageCode,
    coupon: string | null = couponApplied,
  ) {
    setBusy(true);
    setMessage(null);
    setAccepted(false);
    try {
      const res = await fetch(
        `/api/saas/assinaturas/cotacao?productKey=${PRODUCT}&packageCode=${packageCode}&billingCycle=${cycle}${coupon ? `&cupom=${encodeURIComponent(coupon)}` : ""}`,
      );
      if (res.status === 400 && coupon) {
        // Cupom recusado: mostra o motivo e cota sem ele.
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          code?: string;
        } | null;
        setCouponApplied(null);
        await askQuote(packageCode, null);
        // Depois da cotação sem cupom, para a mensagem não ser apagada.
        if (
          body?.code === "AGREEMENT_DATA_REQUIRED" &&
          PRODUCT === "erp_juridico"
        ) {
          setConvenioCode(coupon);
        } else {
          setCouponError(body?.error ?? "Cupom inválido.");
        }
        return;
      }
      if (!res.ok) throw new Error("quote");
      setCouponError(null);
      setQuote((await res.json()) as QuoteBody);
    } catch {
      setMessage("Não foi possível calcular o valor agora. Tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  // Feature-032.3: chegou do site com plano escolhido e ainda não assina esse
  // produto: já pede a cotação (uma vez). O valor continua vindo do servidor.
  useEffect(() => {
    if (preselected.current || state !== "ready" || !initialPackage) return;
    preselected.current = true;
    if (current) return;
    if (!offer?.packages.some((p) => p.code === initialPackage)) return;
    void askQuote(initialPackage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, offer, current, initialPackage]);

  async function confirm() {
    if (!quote || !accepted) return;
    setBusy(true);
    setMessage(null);
    const created = await post<{ subscription?: { id: string } }>(
      "/api/saas/assinaturas",
      {
        productKey: PRODUCT,
        packageCode: quote.quote.packageCode,
        billingCycle: quote.quote.billingCycle,
        quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
        consent: { accepted: true, termsVersion: quote.quote.termsVersion },
        ...(couponApplied ? { cupom: couponApplied } : {}),
      },
      { "Idempotency-Key": idem.current },
    );
    const subscriptionId = created.data?.subscription?.id;
    if (!created.ok || !subscriptionId) {
      setBusy(false);
      setMessage(
        created.status === 403
          ? "Ative a verificação em duas etapas na sua conta para contratar."
          : created.status === 409
            ? "O valor mudou ou você já tem uma assinatura. Atualize a página."
            : "Não foi possível contratar agora. Tente de novo.",
      );
      return;
    }
    await payWith(subscriptionId, method);
    setBusy(false);
  }

  /** Pede ao servidor o pagamento da cobrança aberta pela forma escolhida. */
  async function payWith(
    subscriptionId: string,
    chosen: SaasPaymentMethodCode,
  ) {
    const pay = await post<PayResponse>("/api/saas/assinaturas/pagamento", {
      subscriptionId,
      paymentMethod: chosen,
    });
    if (pay.ok && pay.data?.pix) {
      setFreshPix(pay.data.pix);
      await load();
      return true;
    }
    if (pay.ok && pay.data?.checkoutUrl) {
      window.location.assign(pay.data.checkoutUrl);
      return true;
    }
    if (pay.ok && pay.data?.status === "method_changed") {
      setMessage(
        "Forma de pagamento trocada. A próxima cobrança sai por ela e avisamos por e-mail.",
      );
      await load();
      return true;
    }
    setMessage(
      pay.status === 403
        ? "Ative a verificação em duas etapas na sua conta para contratar."
        : "Não foi possível abrir o pagamento agora. Tente de novo.",
    );
    await load();
    return false;
  }

  async function changeMethod(chosen: SaasPaymentMethodCode) {
    if (!current) return;
    setBusy(true);
    setMessage(null);
    setFreshPix(null);
    await payWith(current.id, chosen);
    setBusy(false);
  }

  async function requestRefund() {
    const charge = current?.lastPaidCharge;
    if (!charge || refundReason.trim().length < 10) return;
    setBusy(true);
    const res = await post<{ id: string }>("/api/saas/assinaturas/estorno", {
      chargeId: charge.id,
      reason: refundReason.trim(),
      idempotencyKey: `${charge.id}-${newKey()}`.slice(0, 80),
    });
    setBusy(false);
    if (res.ok) {
      setRefundSent(true);
      setRefunding(false);
      setRefundNeeds2fa(false);
      return;
    }
    // Bug-031: a recusa dizia sempre "Não foi possível enviar o pedido agora"
    // e escondia o motivo (o mais comum: falta o 2FA, exigido para estorno).
    const failure = (res.data ?? {}) as { code?: string; error?: string };
    if (res.status === 403 && failure.code === "TWO_FACTOR_REQUIRED") {
      setRefundNeeds2fa(true);
      setMessage(null);
      return;
    }
    setMessage(
      res.status === 409
        ? "Já existe um pedido de estorno em andamento para esta cobrança."
        : res.status === 429
          ? res.retryAfterSeconds
            ? `Muitas tentativas. Tente de novo em ${Math.ceil(res.retryAfterSeconds)} s.`
            : "Muitas tentativas. Tente de novo em instantes."
          : res.status === 0
            ? "Sem conexão com o servidor. Confira a internet e tente de novo."
            : (failure.error ?? "Não foi possível enviar o pedido agora."),
    );
  }

  if (state === "loading") {
    return <p aria-busy="true">Carregando planos…</p>;
  }
  if (state === "unavailable") {
    return (
      <p className="text-sm text-muted-foreground">
        Assinatura ainda não disponível.
      </p>
    );
  }
  if (state === "master") {
    return (
      <p role="alert" className="text-sm">
        {MASTER_MESSAGE}{" "}
        <a href="/dashboard/saas" className="font-medium underline">
          Abrir a Gestão SaaS
        </a>
      </p>
    );
  }
  if (state === "forbidden") {
    return (
      <p className="text-sm text-muted-foreground">
        A assinatura é gerenciada pelo titular da organização.
      </p>
    );
  }
  if (state === "error") {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-sm">Não foi possível carregar os planos pagos.</p>
        <Button type="button" variant="outline" onClick={() => void load()}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  return (
    <section aria-labelledby="contratar-titulo" className="space-y-4">
      <h2 id="contratar-titulo" className="text-lg font-semibold">
        Assinatura
      </h2>

      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-zinc-700">
          {notice}
        </p>
      ) : null}

      {current ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <h3 className="text-base font-semibold">
              Plano {planLabel(current.packageCode)}
            </h3>
            <Badge
              variant={current.status === "active" ? "success" : "warning"}
            >
              {STATUS_TEXT[current.status] ?? current.status}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {current.currentPeriodEnd ? (
              <p>Período atual até {day(current.currentPeriodEnd)}.</p>
            ) : null}
            {awaiting || current.openCharge ? (
              <PagamentoAberto
                current={current}
                methods={methods}
                busy={busy}
                twoFactor={twoFactor}
                freshPix={freshPix}
                onChange={(chosen) => void changeMethod(chosen)}
                onCheck={() => void refresh()}
                awaiting={awaiting}
              />
            ) : null}
            {current.status === "active" && current.lastPaidCharge ? (
              refundSent ? (
                <p role="status">
                  Pedido de estorno enviado. A LeadForge responde por e-mail.
                </p>
              ) : refunding ? (
                <div className="space-y-2">
                  <label htmlFor="estorno-motivo" className="block text-xs">
                    Conte o motivo (mínimo 10 caracteres)
                  </label>
                  <textarea
                    id="estorno-motivo"
                    rows={3}
                    maxLength={500}
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                  />
                  {refundNeeds2fa ? (
                    <AvisoDuasEtapas
                      returnTo={returnPath()}
                      acao="pedir estorno"
                    />
                  ) : null}
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      disabled={busy || refundReason.trim().length < 10}
                      onClick={() => void requestRefund()}
                    >
                      Enviar pedido
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setRefunding(false)}
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRefunding(true)}
                >
                  Pedir estorno
                </Button>
              )
            ) : null}
            <CancelarAssinatura
              productKey={PRODUCT}
              status={current.status}
              periodEnd={current.currentPeriodEnd}
              onDone={load}
            />
          </CardContent>
        </Card>
      ) : null}

      {current && current.status === "active" && offer ? (
        <FlowExtras
          subscriptionId={current.id}
          packageCode={current.packageCode}
          billingCycle={current.billingCycle}
          offerAddons={offer.addons ?? []}
          contracted={current.addons ?? []}
          onChanged={load}
        />
      ) : null}

      {offer ? (
        <FlowServicos
          productKey={PRODUCT}
          packageCode={
            current && current.status === "active"
              ? current.packageCode
              : "free"
          }
          services={offer.services ?? []}
        />
      ) : null}

      {!current && !offer && PRODUCT === "erp_juridico" ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Sua organização ainda não usa o Legispro. Adicione o produto para
            começar o período de teste e ver os planos.
          </p>
          <Button
            type="button"
            disabled={busy}
            onClick={() => void addLegispro()}
          >
            Adicionar Legispro
          </Button>
          {message ? (
            <p role="alert" className="text-sm">
              {message}
            </p>
          ) : null}
        </div>
      ) : null}

      {!current && !offer && PRODUCT !== "erp_juridico" ? (
        <p className="text-sm text-muted-foreground">
          Os planos pagos ainda não estão disponíveis para a sua conta.
        </p>
      ) : null}

      {!current && offer ? (
        <>
          <fieldset className="flex items-center gap-4">
            <legend className="sr-only">Ciclo de cobrança</legend>
            {(["monthly", "yearly"] as const).map((value) => (
              <label key={value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="ciclo"
                  checked={cycle === value}
                  onChange={() => {
                    setCycle(value);
                    setQuote(null);
                  }}
                />
                {value === "monthly" ? "Mensal" : "Anual"}
              </label>
            ))}
          </fieldset>
          <ul className="grid gap-4 md:grid-cols-2">
            {offer.packages
              .filter((p) => p.monthlyCents !== null)
              .map((p) => {
                const cents =
                  cycle === "yearly" ? p.yearlyCents : p.monthlyCents;
                const code = p.code;
                return (
                  <li key={p.code}>
                    <Card>
                      <CardHeader>
                        <h3 className="text-base font-semibold">{p.label}</h3>
                      </CardHeader>
                      <CardContent className="space-y-3 text-sm">
                        {cents === null ? (
                          <p>
                            Este plano não tem cobrança{" "}
                            {cycle === "yearly" ? "anual" : "mensal"}.
                          </p>
                        ) : (
                          <p className="text-2xl font-semibold">
                            {brl(cents)}
                            <span className="text-sm font-normal">
                              {cycle === "yearly" ? "/ano" : "/mês"}
                            </span>
                          </p>
                        )}
                        <ul className="list-disc space-y-1 pl-5">
                          {p.modules.map((m) => (
                            <li key={m.label}>
                              {m.label}
                              {m.planned ? " (em breve)" : ""}
                            </li>
                          ))}
                        </ul>
                        <Button
                          type="button"
                          disabled={busy || cents === null}
                          onClick={() => void askQuote(code)}
                        >
                          Contratar {p.label}
                        </Button>
                      </CardContent>
                    </Card>
                  </li>
                );
              })}
          </ul>
        </>
      ) : null}

      {quote ? (
        <Card>
          <CardContent className="space-y-3 p-4 text-sm">
            <p>
              Você vai assinar o plano{" "}
              <strong>{planLabel(quote.quote.packageCode)}</strong> por{" "}
              <strong>
                {brl(quote.adjustments?.totalCents ?? quote.quote.amountCents)}
              </strong>{" "}
              {quote.quote.billingCycle === "yearly" ? "por ano" : "por mês"},
              {method === "credit_card"
                ? "com cobrança recorrente no cartão de crédito. O cartão é informado no Mercado Pago; a LeadForge não o recebe."
                : method === "pix"
                  ? "pagando cada período por Pix. Avisamos por e-mail antes do vencimento, com o link para pagar."
                  : "pagando cada período com cartão de débito, no Mercado Pago. Avisamos por e-mail antes do vencimento, com o link para pagar."}{" "}
              Você pode cancelar quando quiser e, no primeiro pagamento, pedir
              estorno em até 7 dias.
            </p>
            <CouponField
              value={couponInput}
              applied={couponApplied}
              error={couponError}
              busy={busy}
              adjustments={quote.adjustments ?? null}
              onChange={setCouponInput}
              onApply={() => {
                const code = couponInput.trim().toUpperCase();
                setCouponError(null);
                setConvenioCode(null);
                setCouponApplied(code);
                void askQuote(quote.quote.packageCode, code);
              }}
              onRemove={() => {
                setCouponApplied(null);
                setCouponInput("");
                setCouponError(null);
                void askQuote(quote.quote.packageCode, null);
              }}
            />
            {convenioCode ? (
              <ConvenioCheckout
                key={convenioCode}
                code={convenioCode}
                onJoined={() => {
                  setConvenioCode(null);
                  setCouponInput("");
                  void askQuote(quote.quote.packageCode, null);
                }}
                onCancel={() => {
                  setConvenioCode(null);
                  setCouponInput("");
                }}
              />
            ) : null}
            <ConvenioAviso
              agreement={quote.agreement}
              cycle={quote.quote.billingCycle}
            />
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">
                Forma de pagamento
              </legend>
              {methods.map((value) => (
                <label key={value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="forma-pagamento"
                    checked={method === value}
                    onChange={() => setMethod(value)}
                  />
                  {SAAS_PAYMENT_METHOD_LABEL[value]}
                </label>
              ))}
            </fieldset>
            {!twoFactor ? <AvisoDuasEtapas returnTo={returnPath()} /> : null}
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
              />
              <span>Li e aceito os termos da assinatura.</span>
            </label>
            <div className="flex gap-2">
              <Button
                type="button"
                disabled={busy || !accepted || !twoFactor}
                onClick={() => void confirm()}
              >
                {busy
                  ? "Abrindo o pagamento…"
                  : method === "pix"
                    ? "Gerar Pix"
                    : "Ir para o pagamento"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setQuote(null)}
              >
                Voltar
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </section>
  );
}

function isFinished(status: string): boolean {
  return ["ended", "refunded", "abandoned"].includes(status);
}

/** Caminho atual (para voltar ao checkout depois de ativar o 2FA). */
function returnPath(): string {
  if (typeof window === "undefined") return "/conta/plano";
  return `${window.location.pathname}${window.location.search}`;
}

/**
 * Cobrança em aberto: mostra o que falta para pagar (Pix, link do débito ou
 * "confirmando o pagamento") e permite trocar a forma de pagamento AGORA.
 */
function PagamentoAberto({
  current,
  methods,
  busy,
  twoFactor,
  freshPix,
  onChange,
  onCheck,
  awaiting,
}: {
  current: SubscriptionView;
  methods: SaasPaymentMethodCode[];
  busy: boolean;
  twoFactor: boolean;
  freshPix: PixInfo | null;
  onChange: (method: SaasPaymentMethodCode) => void;
  onCheck: () => void;
  awaiting: boolean;
}) {
  const charge = current.openCharge;
  const payment = charge?.payment ?? null;
  const pix = payment?.pix ?? freshPix;
  const chosen = payment?.method ?? current.paymentMethod ?? "credit_card";
  const amount = charge ? brl(charge.amountCents) : "";

  return (
    <div className="space-y-3">
      {pix ? (
        <PixPagamento
          pix={pix}
          amountLabel={amount}
          busy={busy}
          onCheck={onCheck}
          onRegenerate={() => onChange("pix")}
        />
      ) : payment?.checkoutUrl ? (
        <p>
          <a className="underline" href={payment.checkoutUrl}>
            Abrir o pagamento no Mercado Pago ({amount})
          </a>
        </p>
      ) : awaiting ? (
        <p role="status">
          Estamos confirmando o pagamento com o Mercado Pago. Isso pode levar
          alguns instantes; você pode fechar esta página.
        </p>
      ) : null}
      {!twoFactor ? <AvisoDuasEtapas returnTo={returnPath()} /> : null}
      {charge ? (
        <fieldset className="space-y-1" disabled={busy || !twoFactor}>
          <legend className="text-sm font-medium">Forma de pagamento</legend>
          <div className="flex flex-wrap gap-2">
            {methods.map((value) => (
              <Button
                key={value}
                type="button"
                variant={
                  value === chosen && payment ? "primaryContrast" : "outline"
                }
                onClick={() => onChange(value)}
              >
                {value === chosen && payment
                  ? `Pagando com ${SAAS_PAYMENT_METHOD_LABEL[value]}`
                  : `Pagar com ${SAAS_PAYMENT_METHOD_LABEL[value]}`}
              </Button>
            ))}
          </div>
        </fieldset>
      ) : null}
      <Button type="button" variant="outline" onClick={onCheck}>
        Verificar de novo
      </Button>
    </div>
  );
}
