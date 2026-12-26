"use client";

/**
 * Checkout único do LegisPro (Feature-036): uma tela, da landing ao
 * pagamento. Coluna da esquerda = o que a pessoa preenche; coluna da direita =
 * resumo fixo do pedido (no celular, o resumo vem primeiro).
 *
 * Fases: conta (sem sessão) → código do e-mail (vira sessão por ticket de uso
 * único, no mesmo navegador) → organização → pagamento (cartão no Mercado Pago
 * ou Pix na própria tela) → sucesso. Preço e cotação são sempre do servidor:
 * a tela só mostra e envia o hash da cotação.
 */

import { COOKIE_CONSENT_CHANGE_EVENT } from "@backend/lib/tracking/cookieConsent";
import { trackSaasSubscribe } from "./legispro-funnel";
import { RenewalTermsBox } from "./RenewalTermsBox";
import { useCallback, useEffect, useRef, useState } from "react";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { BR_STATES } from "@backend/lib/prospect/scrape/br-locations";
import { maskCpfCnpj, maskPhone } from "@backend/lib/shared/masks";
import {
  SAAS_PAYMENT_METHOD_LABEL,
  type SaasPaymentMethodCode,
} from "@backend/lib/saas-billing/payment-method";
import { SAAS_PACKAGE_LABEL } from "@backend/lib/saas-catalog/labels";
import {
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "@backend/lib/saas-signup/terms";
import type { SignupPlanChoice } from "@backend/lib/saas-signup/destination";
import type {
  CheckoutContact,
  CheckoutRegistration,
} from "@backend/lib/saas-checkout/state";
import type { RegistrationDataView } from "@backend/lib/saas-signup/registration-data-repository";
import { checkBirthDate } from "@backend/lib/saas-signup/age";
import { ResumoContratacao } from "@/app/cadastro/ResumoContratacao";
import { AbrirLegispro } from "@frontend/components/flow/AbrirLegispro";
import { PixPagamento } from "@frontend/components/flow/PixPagamento";
import { nextPollDelay, parseRetryAfter } from "@frontend/components/flow/poll";
import {
  brl,
  newKey,
  post,
  type PayResponse,
  type QuoteBody,
  type StatusBody,
  type SubscriptionView,
} from "@frontend/components/flow/billing-client";
import { checkoutErrorMessage, type ApiFailure } from "./checkout-messages";
import { ConvenioAviso, ConvenioCheckout } from "./Convenio";
import { CouponField, couponFromLocation } from "./CouponField";
import {
  EMPTY_MAIORIDADE,
  MaioridadeCampos,
  maioridadeCompleta,
  maioridadePayload,
  type MaioridadeValue,
} from "@frontend/components/forms/MaioridadeCampos";
import { checkoutStepError, type CheckoutStep } from "./checkout-steps";

const PRODUCT = "erp_juridico" as const;

type Fase = "conta" | "codigo" | "organizacao" | "pagamento" | "sucesso";

export interface CheckoutLegisproProps {
  initial: "anon" | "needs_org" | "ready";
  plan: SignupPlanChoice;
  email?: string;
  organizationName?: string | null;
  contact?: CheckoutContact | null;
  /** Feature-077: dados cadastrais exigidos antes de pagar (teste pelo Google). */
  registration?: CheckoutRegistration | null;
  /** Link para a landing escolher outro plano ("Trocar plano"). */
  plansUrl: string;
}

const onlyDigits = (v: string) => v.replace(/\D/g, "");
const maskCep = (v: string) => {
  const d = onlyDigits(v).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
};

async function getJson<T>(url: string): Promise<{
  ok: boolean;
  status: number;
  data: (T & { code?: string; error?: string }) | null;
  retryAfterSeconds: number | null;
}> {
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    return {
      ok: res.ok,
      status: res.status,
      data: await res.json().catch(() => null),
      retryAfterSeconds: parseRetryAfter(res.headers.get("Retry-After")),
    };
  } catch {
    return { ok: false, status: 0, data: null, retryAfterSeconds: null };
  }
}

export function failureOf(res: {
  status: number;
  data: unknown;
  retryAfterSeconds?: number | null;
}): ApiFailure {
  const body = (res.data ?? {}) as { code?: string; error?: string };
  return {
    status: res.status,
    code: body.code,
    error: body.error,
    retryAfterSeconds: res.retryAfterSeconds ?? null,
  };
}

export const inputClass =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-navy-500 focus:outline-none focus:ring-2 focus:ring-navy-500/30";
const labelClass = "mb-1 block text-xs font-medium text-zinc-600";

export function Field({
  label,
  htmlFor,
  children,
  hint,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
  hint?: string | null;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className={labelClass}>
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1 text-xs text-zinc-500">{hint}</p> : null}
    </div>
  );
}

export function Section({
  title,
  step,
  children,
}: {
  title: string;
  step: number;
  children: React.ReactNode;
}) {
  return (
    <Card className="border-zinc-200 bg-white text-zinc-900 shadow-sm">
      <CardHeader className="pb-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-navy-600 text-xs text-white">
            {step}
          </span>
          {title}
        </h2>
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}

export function Alerta({
  tone = "erro",
  children,
}: {
  tone?: "erro" | "info" | "ok";
  children: React.ReactNode;
}) {
  const cls =
    tone === "erro"
      ? "border-red-200 bg-red-50 text-red-800"
      : tone === "ok"
        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
        : "border-sky-200 bg-sky-50 text-sky-800";
  return (
    <div
      role={tone === "erro" ? "alert" : "status"}
      className={`rounded-lg border px-3 py-2 text-sm ${cls}`}
    >
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Conta + titular + endereço (sem sessão)
// ---------------------------------------------------------------------------

interface ContaForm {
  organizationName: string;
  email: string;
  password: string;
  fullName: string;
  personType: "PF" | "PJ";
  cpfCnpj: string;
  phone: string;
  zipCode: string;
  streetName: string;
  streetNumber: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  accept: boolean;
}

const EMPTY_FORM: ContaForm = {
  organizationName: "",
  email: "",
  password: "",
  fullName: "",
  personType: "PF",
  cpfCnpj: "",
  phone: "",
  zipCode: "",
  streetName: "",
  streetNumber: "",
  complement: "",
  neighborhood: "",
  city: "",
  state: "",
  accept: false,
};

type CepState = "idle" | "buscando" | "ok" | "nao_encontrado" | "falha";

interface EnderecoCampos {
  streetName: string;
  neighborhood: string;
  city: string;
  state: string;
}

/**
 * Busca do endereço pelo CEP no servidor (ViaCEP → BrasilAPI), usada no
 * cadastro e nos dados cadastrais (Feature-077). Falha nunca bloqueia: o
 * endereço sempre pode ser digitado. Devolve a dica para o campo do CEP.
 */
function useCepAutofill<F extends EnderecoCampos>(
  zipCode: string,
  setForm: React.Dispatch<React.SetStateAction<F>>,
): string | null {
  const [cep, setCep] = useState<CepState>("idle");
  const lastCep = useRef("");
  useEffect(() => {
    const digits = onlyDigits(zipCode);
    if (digits.length !== 8 || digits === lastCep.current) return;
    lastCep.current = digits;
    setCep("buscando");
    getJson<{
      status: string;
      address?: {
        address: string;
        neighborhood: string;
        city: string;
        state: string;
      };
    }>(`/api/public/cep/${digits}`).then((res) => {
      if (res.ok && res.data?.address) {
        const a = res.data.address;
        setForm((f) => ({
          ...f,
          streetName: a.address || f.streetName,
          neighborhood: a.neighborhood || f.neighborhood,
          city: a.city || f.city,
          state: BR_STATES.some((uf) => uf.uf === a.state) ? a.state : f.state,
        }));
        setCep("ok");
      } else {
        setCep(res.status === 404 ? "nao_encontrado" : "falha");
      }
    });
  }, [zipCode, setForm]);
  return cep === "buscando"
    ? "Buscando…"
    : cep === "nao_encontrado"
      ? "CEP não encontrado. Confira os números ou preencha o endereço."
      : cep === "falha"
        ? "Não deu para buscar o CEP agora. Preencha o endereço."
        : null;
}

function ContaFase({
  plan,
  onSent,
}: {
  plan: SignupPlanChoice;
  onSent: (email: string) => void;
}) {
  const [form, setForm] = useState<ContaForm>(EMPTY_FORM);
  const [siteKey, setSiteKey] = useState<string | null | undefined>(undefined);
  const [token, setToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<CheckoutStep>(0);
  const [maioridade, setMaioridade] =
    useState<MaioridadeValue>(EMPTY_MAIORIDADE);
  const formRef = useRef<HTMLFormElement>(null);
  const stepped = useRef(false);

  const set = <K extends keyof ContaForm>(key: K, value: ContaForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const onToken = useCallback((t: string) => setToken(t), []);

  useEffect(() => {
    if (!stepped.current) {
      stepped.current = true;
      return;
    }
    formRef.current?.querySelector<HTMLElement>("input, select")?.focus();
  }, [step]);

  useEffect(() => {
    fetch("/api/turnstile")
      .then((r) => (r.ok ? r.json() : { siteKey: null }))
      .then((b: { siteKey?: string | null }) => setSiteKey(b.siteKey ?? null))
      .catch(() => setSiteKey(null));
  }, []);

  const cepHint = useCepAutofill(form.zipCode, setForm);

  const ready =
    form.accept &&
    // Feature-074.3: no LegisPro a data é opcional; a declaração, não.
    maioridadeCompleta(maioridade, "optional") &&
    (siteKey === null || (Boolean(siteKey) && Boolean(token)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const issue = checkoutStepError(step, form);
    if (issue) {
      setStep(issue.step);
      setError(issue.message);
      return;
    }
    if (step < 2) {
      setError(null);
      setStep((current) => (current + 1) as CheckoutStep);
      return;
    }
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    const res = await post<{ ok?: boolean; code?: string; error?: string }>(
      "/api/auth/cadastro",
      {
        organizationName: form.organizationName,
        email: form.email,
        password: form.password,
        turnstileToken: token || undefined,
        produto: PRODUCT,
        plano: plan.plano,
        ciclo: plan.ciclo,
        contact: {
          fullName: form.fullName,
          personType: form.personType,
          cpfCnpj: onlyDigits(form.cpfCnpj),
          phone: onlyDigits(form.phone),
          zipCode: onlyDigits(form.zipCode),
          streetName: form.streetName,
          streetNumber: form.streetNumber,
          complement: form.complement,
          neighborhood: form.neighborhood,
          city: form.city,
          state: form.state,
        },
        acceptTerms: true,
        termsVersion: SIGNUP_TERMS_VERSION,
        privacyVersion: SIGNUP_PRIVACY_VERSION,
        intencao: "compra",
        ...maioridadePayload(maioridade, "optional"),
      },
    );
    setBusy(false);
    if (res.ok) {
      onSent(form.email);
      return;
    }
    setError(checkoutErrorMessage(failureOf(res)));
    // Só depois da recusa do servidor o desafio é refeito (nunca no envio).
    if (res.data?.code?.startsWith("TURNSTILE_")) {
      setToken("");
      setResetKey((k) => k + 1);
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} className="space-y-4" noValidate>
      <ol
        aria-label="Etapas do cadastro"
        className="flex flex-wrap gap-2 text-xs"
      >
        {(["Conta", "Titular", "Endereço"] as const).map((name, index) => (
          <li key={name}>
            <button
              type="button"
              aria-current={step === index ? "step" : undefined}
              disabled={index > step}
              onClick={() => {
                if (index < step) {
                  setError(null);
                  setStep(index as CheckoutStep);
                }
              }}
              className="min-h-11 rounded-lg border border-zinc-200 px-3 text-zinc-700 disabled:opacity-50"
            >
              {index + 1}. {name}
            </button>
          </li>
        ))}
      </ol>
      <p className="sr-only">Passo {step + 1} de 3</p>
      {step === 0 ? (
        <Section title="Sua conta" step={1}>
          <Field label="Nome do escritório" htmlFor="org">
            <input
              id="org"
              className={inputClass}
              required
              minLength={2}
              maxLength={120}
              value={form.organizationName}
              onChange={(e) => set("organizationName", e.target.value)}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="E-mail" htmlFor="email">
              <input
                id="email"
                type="email"
                autoComplete="email"
                className={inputClass}
                required
                value={form.email}
                onChange={(e) => set("email", e.target.value)}
              />
            </Field>
            <Field label="Senha" htmlFor="senha" hint="Mínimo de 8 caracteres.">
              <PasswordInput
                id="senha"
                autoComplete="new-password"
                className={inputClass}
                required
                minLength={8}
                value={form.password}
                onChange={(e) => set("password", e.target.value)}
              />
            </Field>
          </div>
        </Section>
      ) : null}

      {step === 1 ? (
        <Section title="Titular" step={2}>
          <Field label="Nome completo" htmlFor="nome">
            <input
              id="nome"
              autoComplete="name"
              className={inputClass}
              required
              value={form.fullName}
              onChange={(e) => set("fullName", e.target.value)}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Pessoa" htmlFor="tipo">
              <select
                id="tipo"
                className={inputClass}
                value={form.personType}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    personType: e.target.value as "PF" | "PJ",
                    cpfCnpj: "",
                  }))
                }
              >
                <option value="PF">Física (CPF)</option>
                <option value="PJ">Jurídica (CNPJ)</option>
              </select>
            </Field>
            <Field
              label={form.personType === "PF" ? "CPF" : "CNPJ"}
              htmlFor="doc"
            >
              <input
                id="doc"
                inputMode="numeric"
                className={inputClass}
                required
                value={form.cpfCnpj}
                onChange={(e) =>
                  set("cpfCnpj", maskCpfCnpj(e.target.value, form.personType))
                }
              />
            </Field>
            <Field label="Telefone com DDD" htmlFor="fone">
              <input
                id="fone"
                inputMode="tel"
                autoComplete="tel"
                className={inputClass}
                required
                value={form.phone}
                onChange={(e) => set("phone", maskPhone(e.target.value))}
              />
            </Field>
          </div>
        </Section>
      ) : null}

      {step === 2 ? (
        <Section title="Endereço" step={3}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="CEP" htmlFor="cep" hint={cepHint}>
              <input
                id="cep"
                inputMode="numeric"
                autoComplete="postal-code"
                className={inputClass}
                required
                value={form.zipCode}
                onChange={(e) => set("zipCode", maskCep(e.target.value))}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Rua" htmlFor="rua">
                <input
                  id="rua"
                  className={inputClass}
                  required
                  value={form.streetName}
                  onChange={(e) => set("streetName", e.target.value)}
                />
              </Field>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Número" htmlFor="numero">
              <input
                id="numero"
                className={inputClass}
                required
                value={form.streetNumber}
                onChange={(e) => set("streetNumber", e.target.value)}
              />
            </Field>
            <Field label="Complemento" htmlFor="compl">
              <input
                id="compl"
                className={inputClass}
                value={form.complement}
                onChange={(e) => set("complement", e.target.value)}
              />
            </Field>
            <Field label="Bairro" htmlFor="bairro">
              <input
                id="bairro"
                className={inputClass}
                required
                value={form.neighborhood}
                onChange={(e) => set("neighborhood", e.target.value)}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Field label="Cidade" htmlFor="cidade">
                <input
                  id="cidade"
                  className={inputClass}
                  required
                  value={form.city}
                  onChange={(e) => set("city", e.target.value)}
                />
              </Field>
            </div>
            <Field label="UF" htmlFor="uf">
              <select
                id="uf"
                className={inputClass}
                required
                value={form.state}
                onChange={(e) => set("state", e.target.value)}
              >
                <option value="">—</option>
                {BR_STATES.map((uf) => (
                  <option key={uf.uf} value={uf.uf}>
                    {uf.uf}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </Section>
      ) : null}

      {step === 2 ? (
        <div className="space-y-3">
          <MaioridadeCampos
            idPrefix="checkout"
            value={maioridade}
            onChange={setMaioridade}
            birthDate="optional"
          />
          <label className="flex items-start gap-2 text-sm text-zinc-700">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.accept}
              onChange={(e) => set("accept", e.target.checked)}
            />
            <span>
              Li e aceito os{" "}
              <a
                href="/politicas/termos"
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Termos de Uso
              </a>{" "}
              e a{" "}
              <a
                href="/politicas/privacidade"
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Política de Privacidade
              </a>
              .
            </span>
          </label>
          {siteKey ? (
            <TurnstileWidget
              siteKey={siteKey}
              onToken={onToken}
              resetKey={resetKey}
              theme="light"
            />
          ) : siteKey === undefined ? (
            <p className="text-xs text-zinc-500">
              Carregando a verificação de segurança…
            </p>
          ) : null}
          {!ready && siteKey && !token ? (
            <p className="text-center text-xs text-zinc-500">
              Confirme a verificação de segurança para continuar.
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? <Alerta>{error}</Alerta> : null}
      <div className="flex gap-2">
        {step > 0 ? (
          <Button
            type="button"
            variant="outline"
            className="shrink-0"
            onClick={() => {
              setError(null);
              setStep((current) => (current - 1) as CheckoutStep);
            }}
          >
            Voltar
          </Button>
        ) : null}
        {step < 2 ? (
          <Button type="submit" className="w-full">
            Continuar
          </Button>
        ) : (
          <Button type="submit" className="w-full" disabled={busy || !ready}>
            {busy ? "Enviando…" : "Criar conta e continuar"}
          </Button>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Código do e-mail → sessão (ticket de uso único)
// ---------------------------------------------------------------------------

export function CodigoFase({
  email,
  loginUrl,
  onSession,
  onChangeEmail,
  loginMessage = "E-mail confirmado. Entre com o seu e-mail e senha para continuar o pagamento — o plano escolhido fica guardado.",
}: {
  email: string;
  loginUrl: string;
  onSession: () => void;
  onChangeEmail: () => void;
  /** Feature-074.3: o teste não fala em pagamento nem em plano. */
  loginMessage?: string;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [resent, setResent] = useState<"idle" | "sending" | "sent" | "error">(
    "idle",
  );

  // Feature-074.3: reenvio pelo vínculo do servidor (cookie de cadastro
  // pendente); o limite por conta e por IP é da rota. A resposta é genérica.
  async function resend() {
    if (resent === "sending") return;
    setResent("sending");
    const res = await post<{ ok?: boolean }>(
      "/api/auth/verificar-email/reenviar",
      { email },
    );
    setResent(res.ok ? "sent" : "error");
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError(null);
    const res = await post<{ ok?: boolean; sessao?: boolean; error?: string }>(
      "/api/auth/verificar-email/codigo",
      { code, sessao: true },
    );
    if (!res.ok) {
      setBusy(false);
      setError(checkoutErrorMessage(failureOf(res)));
      return;
    }
    if (!res.data?.sessao) {
      setBusy(false);
      setNeedsLogin(true);
      return;
    }
    const signed = await signIn("checkout-ticket", { redirect: false });
    setBusy(false);
    if (!signed || signed.error) {
      setNeedsLogin(true);
      return;
    }
    onSession();
  }

  if (needsLogin) {
    return (
      <Alerta tone="info">
        {loginMessage}{" "}
        <a href={loginUrl} className="font-medium underline">
          Entrar
        </a>
      </Alerta>
    );
  }
  const masked = email.replace(/^(.).*(@.*)$/, "$1•••$2");
  return (
    <Section title="Confirme o seu e-mail" step={1}>
      <p className="text-sm text-zinc-600">
        Enviamos um código de 6 dígitos para <strong>{masked}</strong>.{" "}
        <button
          type="button"
          onClick={onChangeEmail}
          className="text-navy-700 underline"
        >
          Trocar e-mail
        </button>
      </p>
      <form onSubmit={confirm} className="flex flex-col gap-3 sm:flex-row">
        <input
          aria-label="Código de 6 dígitos"
          inputMode="numeric"
          autoComplete="one-time-code"
          className={`${inputClass} sm:max-w-[10rem] tracking-[0.3em]`}
          value={code}
          onChange={(e) => setCode(onlyDigits(e.target.value).slice(0, 6))}
        />
        <Button type="submit" disabled={busy || code.length !== 6}>
          {busy ? "Confirmando…" : "Confirmar e continuar"}
        </Button>
      </form>
      {error ? <Alerta>{error}</Alerta> : null}
      <p className="text-sm text-zinc-600">
        Não chegou? Confira o spam ou{" "}
        <button
          type="button"
          onClick={resend}
          disabled={resent === "sending"}
          className="min-h-11 text-navy-700 underline disabled:opacity-60"
        >
          reenviar o código
        </button>
        .
      </p>
      {resent === "sent" ? (
        <Alerta tone="ok">
          Se o cadastro estiver pendente, um novo código foi enviado. O código
          anterior deixa de valer.
        </Alerta>
      ) : resent === "error" ? (
        <Alerta>
          Muitas tentativas. Aguarde alguns minutos para pedir outro código.
        </Alerta>
      ) : null}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Pagamento (com sessão e organização)
// ---------------------------------------------------------------------------

function PagamentoFase({
  plan,
  onPaid,
  onRegistrationPending,
}: {
  plan: SignupPlanChoice;
  onPaid: () => void;
  /** Feature-077: o servidor recusou (409) por falta de dado cadastral. */
  onRegistrationPending: (missingFields: string[]) => void;
}) {
  const [status, setStatus] = useState<StatusBody | null>(null);
  const [quote, setQuote] = useState<QuoteBody | null>(null);
  const [method, setMethod] = useState<SaasPaymentMethodCode>("credit_card");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idem = useRef(newKey());

  const current: SubscriptionView | null =
    status?.subscriptions.find(
      (s) =>
        (s.productKey ?? "") === PRODUCT &&
        !["ended", "refunded", "abandoned"].includes(s.status),
    ) ?? null;

  const loadStatus = useCallback(async () => {
    const res = await getJson<StatusBody>("/api/saas/assinaturas");
    if (res.ok && res.data) setStatus(res.data);
    else setError(checkoutErrorMessage(failureOf(res)));
  }, []);

  // Feature-038.3: cupom (da URL ou digitado). O servidor valida e calcula.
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

  const loadQuote = useCallback(async () => {
    const qs = new URLSearchParams({
      productKey: PRODUCT,
      packageCode: plan.plano,
      billingCycle: plan.ciclo,
    });
    if (couponApplied) qs.set("cupom", couponApplied);
    const res = await getJson<QuoteBody>(`/api/saas/assinaturas/cotacao?${qs}`);
    if (res.ok && res.data) {
      setQuote(res.data);
      if (couponApplied) setCouponError(null);
    } else if (res.data?.code === "AGREEMENT_DATA_REQUIRED") {
      setConvenioCode(couponApplied);
      setCouponApplied(null);
    } else if (res.data?.code === "COUPON_INVALID") {
      // Cupom recusado: mostra o motivo e segue sem ele.
      setCouponError(res.data.error ?? "Cupom inválido.");
      setCouponApplied(null);
    } else {
      setError(checkoutErrorMessage(failureOf(res)));
    }
  }, [plan.plano, plan.ciclo, couponApplied]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (status && !current) void loadQuote();
  }, [status, current, loadQuote]);

  useEffect(() => {
    const methods = status?.paymentMethods ?? ["credit_card", "pix"];
    if (!methods.includes(method)) setMethod(methods[0] ?? "credit_card");
  }, [status, method]);

  useEffect(() => {
    if (current && current.status !== "pending_payment") onPaid();
  }, [current, onPaid]);

  useEffect(() => {
    const charge = current?.lastPaidCharge;
    if (!charge) return;
    const paid = {
      id: charge.id,
      status: charge.status,
      amountCents: charge.amountCents,
      currency: charge.currency,
    };
    // Feature-061: só Subscribe (pixel institucional). O servidor envia o
    // mesmo evento pelo webhook; a Meta deduplica pelo event_id.
    const send = () => trackSaasSubscribe(paid, plan);
    send();
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, send);
    return () => window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, send);
  }, [current, plan]);

  // Releitura do pagamento (Bug-030): 5 s → 30 s, para aos 10 min; 429 espera.
  const refresh = useCallback(async (): Promise<number | null> => {
    if (!current) return null;
    const res = await post<{ subscription: SubscriptionView }>(
      "/api/saas/assinaturas/pagamento/atualizar",
      { subscriptionId: current.id },
    );
    if (res.ok && res.data) {
      const fresh = res.data.subscription;
      setStatus((s) =>
        s
          ? {
              ...s,
              subscriptions: s.subscriptions.map((x) =>
                x.id === fresh.id ? fresh : x,
              ),
            }
          : s,
      );
    }
    return res.status === 429 ? (res.retryAfterSeconds ?? null) : null;
  }, [current]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const awaitingId = current?.status === "pending_payment" ? current.id : null;
  useEffect(() => {
    if (!awaitingId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const schedule = (previous: number | null, retryAfter: number | null) => {
      const delay = nextPollDelay({
        previousMs: previous,
        elapsedMs: Date.now() - started,
        retryAfterSeconds: retryAfter,
      });
      if (delay === null || cancelled) return;
      timer = setTimeout(
        async () => schedule(delay, await refreshRef.current()),
        delay,
      );
    };
    schedule(null, null);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [awaitingId]);

  /** 409 DADOS_CADASTRAIS_PENDENTES: volta para o formulário dos dados. */
  function registrationPending(res: { status: number; data: unknown }) {
    const body = (res.data ?? {}) as {
      code?: string;
      missingFields?: unknown;
    };
    if (res.status !== 409 || body.code !== "DADOS_CADASTRAIS_PENDENTES") {
      return false;
    }
    onRegistrationPending(
      Array.isArray(body.missingFields)
        ? body.missingFields.filter((f): f is string => typeof f === "string")
        : [],
    );
    return true;
  }

  async function pay(subscriptionId: string, chosen: SaasPaymentMethodCode) {
    const res = await post<PayResponse>("/api/saas/assinaturas/pagamento", {
      subscriptionId,
      paymentMethod: chosen,
    });
    if (registrationPending(res)) return;
    if (!res.ok || !res.data) {
      setError(checkoutErrorMessage(failureOf(res)));
      return;
    }
    if (res.data.checkoutUrl) {
      window.location.assign(res.data.checkoutUrl);
      return;
    }
    await loadStatus();
  }

  async function confirm() {
    if (!quote || busy) return;
    setBusy(true);
    setError(null);
    const res = await post<{ subscription: SubscriptionView }>(
      "/api/saas/assinaturas",
      {
        productKey: PRODUCT,
        packageCode: plan.plano,
        billingCycle: plan.ciclo,
        quote: { hash: quote.quoteHash, issuedAt: quote.quote.issuedAt },
        consent: { accepted: true, termsVersion: quote.quote.termsVersion },
        ...(couponApplied ? { cupom: couponApplied } : {}),
      },
      { "Idempotency-Key": idem.current },
    );
    if (registrationPending(res)) {
      setBusy(false);
      return;
    }
    if (!res.ok || !res.data) {
      setBusy(false);
      if (failureOf(res).code === "COUPON_INVALID") {
        setCouponError(failureOf(res).error ?? "Cupom inválido.");
        setCouponApplied(null);
        idem.current = newKey();
        return;
      }
      if (failureOf(res).code === "AGREEMENT_DATA_REQUIRED") {
        setConvenioCode(couponApplied);
        setCouponApplied(null);
        idem.current = newKey();
        return;
      }
      setError(checkoutErrorMessage(failureOf(res)));
      if (res.status === 409) {
        idem.current = newKey();
        await loadQuote();
      }
      return;
    }
    await pay(res.data.subscription.id, method);
    setBusy(false);
  }

  if (!status) {
    return error ? (
      <Alerta>{error}</Alerta>
    ) : (
      <p className="text-sm text-zinc-500">Carregando…</p>
    );
  }

  if (current?.status === "pending_payment") {
    const payment = current.openCharge?.payment;
    const amount = current.openCharge
      ? brl(current.openCharge.amountCents)
      : "";
    return (
      <Section title="Pagamento" step={2}>
        {payment?.method === "pix" && payment.pix ? (
          <PixPagamento
            pix={payment.pix}
            amountLabel={amount}
            busy={busy}
            onCheck={() => void refresh()}
            onRegenerate={async () => {
              setBusy(true);
              await pay(current.id, "pix");
              setBusy(false);
            }}
          />
        ) : payment?.checkoutUrl ? (
          <div className="space-y-2">
            <p className="text-sm text-zinc-700">
              O pagamento com cartão é feito no Mercado Pago (a LeadForge não
              recebe os dados do cartão).
            </p>
            <Button
              onClick={() => window.location.assign(payment.checkoutUrl!)}
            >
              Continuar no Mercado Pago
            </Button>
          </div>
        ) : (
          <Alerta tone="info">Estamos confirmando o seu pagamento…</Alerta>
        )}
        {error ? <Alerta>{error}</Alerta> : null}
      </Section>
    );
  }

  const methods = status.paymentMethods ?? ["credit_card", "pix"];
  return (
    <Section title="Pagamento" step={2}>
      {quote ? (
        <p className="text-sm text-zinc-700">
          Total desta cobrança:{" "}
          <strong>
            {brl(quote.adjustments?.totalCents ?? quote.quote.amountCents)}
          </strong>{" "}
          ({quote.quote.billingCycle === "yearly" ? "anual" : "mensal"})
        </p>
      ) : (
        <p className="text-sm text-zinc-500">Calculando o valor…</p>
      )}
      <CouponField
        value={couponInput}
        applied={couponApplied}
        error={couponError}
        busy={busy}
        adjustments={quote?.adjustments ?? null}
        onChange={setCouponInput}
        onApply={() => {
          setCouponError(null);
          setConvenioCode(null);
          setCouponApplied(couponInput.trim().toUpperCase());
        }}
        onRemove={() => {
          setCouponApplied(null);
          setCouponInput("");
          setCouponError(null);
        }}
      />
      {convenioCode ? (
        <ConvenioCheckout
          key={convenioCode}
          code={convenioCode}
          onJoined={() => {
            setConvenioCode(null);
            setCouponInput("");
            setCouponError(null);
            void loadQuote();
          }}
          onCancel={() => {
            setConvenioCode(null);
            setCouponInput("");
          }}
        />
      ) : null}
      <ConvenioAviso agreement={quote?.agreement} cycle={plan.ciclo} />
      <fieldset className="space-y-2">
        <legend className={labelClass}>Forma de pagamento</legend>
        {methods.map((m) => (
          <label
            key={m}
            className="flex items-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-sm"
          >
            <input
              type="radio"
              name="metodo"
              value={m}
              checked={method === m}
              onChange={() => setMethod(m)}
            />
            {SAAS_PAYMENT_METHOD_LABEL[m]}
            {m === "pix" ? (
              <span className="text-xs text-zinc-500">
                · QR Code nesta tela
              </span>
            ) : null}
            {m === "credit_card" ? (
              <span className="text-xs text-zinc-500">
                · renova automático no Mercado Pago
              </span>
            ) : null}
          </label>
        ))}
      </fieldset>
      {quote?.renewalTerms ? (
        <RenewalTermsBox terms={quote.renewalTerms} />
      ) : null}
      <label className="flex items-start gap-2 text-sm text-zinc-700">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={accepted}
          onChange={(e) => setAccepted(e.target.checked)}
        />
        <span>
          {quote?.renewalTerms
            ? "Li o quadro “Como funciona a renovação” e aceito os termos da assinatura."
            : "Li e aceito os termos da assinatura."}
        </span>
      </label>
      {error ? <Alerta>{error}</Alerta> : null}
      <Button
        className="w-full"
        disabled={!quote || !accepted || busy}
        onClick={() => void confirm()}
      >
        {busy
          ? "Aguarde…"
          : method === "pix"
            ? "Gerar Pix"
            : "Ir para o pagamento"}
      </Button>
    </Section>
  );
}

// ---------------------------------------------------------------------------

export function CheckoutLegispro(props: CheckoutLegisproProps) {
  const [fase, setFase] = useState<Fase>(
    props.initial === "anon"
      ? "conta"
      : props.initial === "needs_org"
        ? "organizacao"
        : "pagamento",
  );
  const [email, setEmail] = useState(props.email ?? "");
  const [error, setError] = useState<string | null>(null);
  const planLabel = `${SAAS_PACKAGE_LABEL[props.plan.plano]} ${props.plan.ciclo === "yearly" ? "anual" : "mensal"}`;
  const here = `/checkout?produto=${PRODUCT}&plano=${props.plan.plano}&ciclo=${props.plan.ciclo}`;
  const onPaid = useCallback(() => setFase("sucesso"), []);
  // Feature-077: dados cadastrais antes de pagar (teste pelo Google).
  const [contact, setContact] = useState(props.contact ?? null);
  const [registration, setRegistration] = useState(props.registration ?? null);
  const needsRegistration = Boolean(
    registration?.required && registration.missingFields.length > 0,
  );
  const onRegistrationPending = useCallback((missingFields: string[]) => {
    setRegistration((current) =>
      current
        ? {
            ...current,
            required: true,
            missingFields: (missingFields.length > 0
              ? missingFields
              : ["contactName"]) as CheckoutRegistration["missingFields"],
          }
        : current,
    );
  }, []);

  // Organização do checkout: sem parar no 2FA (convite depois do pagamento).
  useEffect(() => {
    if (fase !== "organizacao") return;
    let cancelled = false;
    post<{ ok?: boolean; error?: string }>("/api/auth/cadastro/concluir", {
      action: "provision_checkout",
    }).then((res) => {
      if (cancelled) return;
      if (res.ok) setFase("pagamento");
      else setError(checkoutErrorMessage(failureOf(res)));
    });
    return () => {
      cancelled = true;
    };
  }, [fase]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="order-2 space-y-4 lg:order-1">
        {fase === "conta" ? (
          <ContaFase
            plan={props.plan}
            onSent={(mail) => {
              setEmail(mail);
              setFase("codigo");
            }}
          />
        ) : null}
        {fase === "codigo" ? (
          <CodigoFase
            email={email}
            loginUrl={`/login?next=${encodeURIComponent(here)}`}
            onSession={() => setFase("organizacao")}
            onChangeEmail={() => setFase("conta")}
          />
        ) : null}
        {fase === "organizacao" ? (
          error ? (
            <Alerta>{error}</Alerta>
          ) : (
            <Alerta tone="info">Preparando o seu escritório…</Alerta>
          )
        ) : null}
        {fase === "pagamento" && needsRegistration && registration ? (
          <DadosCadastraisFase
            contact={contact}
            registration={registration}
            onSaved={(view) => {
              setContact(contactFromView(view));
              setRegistration({
                required: view.required,
                missingFields: view.missingFields,
                birthDateSet: view.values.birthDate !== null,
                suggestedName: null,
              });
            }}
          />
        ) : null}
        {fase === "pagamento" && !needsRegistration ? (
          <>
            {/* Conta de teste (só e-mail e senha) não tem titular: o pagamento
                só precisa do e-mail, então não há quadro vazio nem formulário. */}
            {contact?.fullName ? (
              <DadosTitular contact={contact} email={email} />
            ) : null}
            <PagamentoFase
              plan={props.plan}
              onPaid={onPaid}
              onRegistrationPending={onRegistrationPending}
            />
          </>
        ) : null}
        {fase === "sucesso" ? <Sucesso planLabel={planLabel} /> : null}
      </div>
      <aside className="order-1 lg:order-2">
        <div className="space-y-3 lg:sticky lg:top-6">
          <ResumoContratacao
            productKey={PRODUCT}
            planChoice={`${props.plan.plano}.${props.plan.ciclo}`}
          />
          {fase !== "sucesso" ? (
            <a
              href={props.plansUrl}
              className="block text-center text-xs text-zinc-500 underline"
            >
              Trocar plano
            </a>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dados cadastrais antes de pagar (Feature-077: teste criado pelo Google)
// ---------------------------------------------------------------------------

interface DadosForm {
  contactName: string;
  personType: "PF" | "PJ";
  cpfCnpj: string;
  phone: string;
  birthDate: string;
  zipCode: string;
  streetName: string;
  streetNumber: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
}

/** O que o PUT devolve, no formato que o resumo do titular usa. */
function contactFromView(view: RegistrationDataView): CheckoutContact {
  const v = view.values;
  return {
    fullName: v.contactName,
    personType: v.personType,
    documentMasked: v.cpfCnpj,
    phone: v.phone,
    zipCode: v.zipCode,
    streetName: v.streetName,
    streetNumber: v.streetNumber,
    complement: v.complement,
    neighborhood: v.neighborhood,
    city: v.city,
    state: v.state,
  };
}

function DadosCadastraisFase({
  contact,
  registration,
  onSaved,
}: {
  contact: CheckoutContact | null;
  registration: CheckoutRegistration;
  onSaved: (view: RegistrationDataView) => void;
}) {
  // Pré-preenche o que já foi salvo (inclusive pelo popup do LegisPro).
  const [form, setForm] = useState<DadosForm>(() => ({
    contactName: contact?.fullName ?? registration.suggestedName ?? "",
    personType: contact?.personType ?? "PF",
    cpfCnpj: "",
    phone: contact?.phone ? maskPhone(contact.phone) : "",
    birthDate: "",
    zipCode: contact?.zipCode ? maskCep(contact.zipCode) : "",
    streetName: contact?.streetName ?? "",
    streetNumber: contact?.streetNumber ?? "",
    complement: contact?.complement ?? "",
    neighborhood: contact?.neighborhood ?? "",
    city: contact?.city ?? "",
    state: contact?.state ?? "",
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const cepHint = useCepAutofill(form.zipCode, setForm);
  // Documento já gravado volta só mascarado: em branco = manter.
  const savedDocument =
    contact?.documentMasked && contact.personType === form.personType
      ? contact.documentMasked
      : null;

  // Erro de um campo some quando ele é editado (os outros ficam).
  const set = <K extends keyof DadosForm>(key: K, value: DadosForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFieldErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };
  const hint = (key: keyof DadosForm, fallback?: string | null) =>
    fieldErrors[key] ?? fallback ?? null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!registration.birthDateSet) {
      const check = checkBirthDate(form.birthDate, new Date());
      if (!check.ok) {
        setFieldErrors({ birthDate: check.message });
        setError("Revise os dados destacados.");
        return;
      }
    }
    setBusy(true);
    setError(null);
    setFieldErrors({});
    const body = {
      contactName: form.contactName.trim(),
      personType: form.personType,
      ...(onlyDigits(form.cpfCnpj)
        ? { cpfCnpj: onlyDigits(form.cpfCnpj) }
        : {}),
      phone: onlyDigits(form.phone),
      ...(registration.birthDateSet ? {} : { birthDate: form.birthDate }),
      zipCode: onlyDigits(form.zipCode),
      streetName: form.streetName.trim(),
      streetNumber: form.streetNumber.trim(),
      complement: form.complement.trim(),
      neighborhood: form.neighborhood.trim(),
      city: form.city.trim(),
      state: form.state,
    };
    let res: {
      ok: boolean;
      status: number;
      data:
        | (RegistrationDataView & {
            error?: string;
            fieldErrors?: Record<string, string>;
          })
        | null;
    };
    try {
      const response = await fetch("/api/saas/assinaturas/dados-cadastrais", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      });
      res = {
        ok: response.ok,
        status: response.status,
        data: await response.json().catch(() => null),
      };
    } catch {
      res = { ok: false, status: 0, data: null };
    }
    setBusy(false);
    if (res.ok && res.data) {
      if (res.data.missingFields.length > 0) {
        setError("Ainda falta preencher algum dado obrigatório.");
      }
      onSaved(res.data);
      return;
    }
    setFieldErrors(res.data?.fieldErrors ?? {});
    setError(checkoutErrorMessage(failureOf(res)));
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Section title="Complete seus dados para concluir a assinatura" step={1}>
        <p className="text-sm text-zinc-600">
          Precisamos destes dados para emitir a cobrança. O que você já informou
          veio preenchido: é só conferir.
        </p>
        <Field
          label="Nome completo"
          htmlFor="dc-nome"
          hint={hint("contactName")}
        >
          <input
            id="dc-nome"
            autoComplete="name"
            className={inputClass}
            required
            value={form.contactName}
            onChange={(e) => set("contactName", e.target.value)}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Pessoa" htmlFor="dc-tipo">
            <select
              id="dc-tipo"
              className={inputClass}
              value={form.personType}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  personType: e.target.value as "PF" | "PJ",
                  cpfCnpj: "",
                }))
              }
            >
              <option value="PF">Física (CPF)</option>
              <option value="PJ">Jurídica (CNPJ)</option>
            </select>
          </Field>
          <Field
            label={form.personType === "PF" ? "CPF" : "CNPJ"}
            htmlFor="dc-doc"
            hint={hint(
              "cpfCnpj",
              savedDocument
                ? `Já informado (${savedDocument}). Deixe em branco para manter.`
                : null,
            )}
          >
            <input
              id="dc-doc"
              inputMode="numeric"
              className={inputClass}
              required={!savedDocument}
              placeholder={savedDocument ?? undefined}
              value={form.cpfCnpj}
              onChange={(e) =>
                set("cpfCnpj", maskCpfCnpj(e.target.value, form.personType))
              }
            />
          </Field>
          <Field
            label="Telefone / WhatsApp"
            htmlFor="dc-fone"
            hint={hint("phone")}
          >
            <input
              id="dc-fone"
              inputMode="tel"
              autoComplete="tel"
              className={inputClass}
              required
              value={form.phone}
              onChange={(e) => set("phone", maskPhone(e.target.value))}
            />
          </Field>
        </div>
        {registration.birthDateSet ? null : (
          <Field
            label="Data de nascimento"
            htmlFor="dc-nascimento"
            hint={hint("birthDate", "É preciso ter 18 anos ou mais.")}
          >
            <input
              id="dc-nascimento"
              type="date"
              autoComplete="bday"
              className={inputClass}
              required
              value={form.birthDate}
              onChange={(e) => set("birthDate", e.target.value)}
            />
          </Field>
        )}
      </Section>

      <Section title="Endereço" step={2}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="CEP" htmlFor="dc-cep" hint={hint("zipCode", cepHint)}>
            <input
              id="dc-cep"
              inputMode="numeric"
              autoComplete="postal-code"
              className={inputClass}
              required
              value={form.zipCode}
              onChange={(e) => set("zipCode", maskCep(e.target.value))}
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Rua" htmlFor="dc-rua" hint={hint("streetName")}>
              <input
                id="dc-rua"
                className={inputClass}
                required
                value={form.streetName}
                onChange={(e) => set("streetName", e.target.value)}
              />
            </Field>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Número" htmlFor="dc-numero" hint={hint("streetNumber")}>
            <input
              id="dc-numero"
              className={inputClass}
              required
              value={form.streetNumber}
              onChange={(e) => set("streetNumber", e.target.value)}
            />
          </Field>
          <Field label="Complemento" htmlFor="dc-compl">
            <input
              id="dc-compl"
              className={inputClass}
              value={form.complement}
              onChange={(e) => set("complement", e.target.value)}
            />
          </Field>
          <Field label="Bairro" htmlFor="dc-bairro" hint={hint("neighborhood")}>
            <input
              id="dc-bairro"
              className={inputClass}
              required
              value={form.neighborhood}
              onChange={(e) => set("neighborhood", e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="Cidade" htmlFor="dc-cidade" hint={hint("city")}>
              <input
                id="dc-cidade"
                className={inputClass}
                required
                value={form.city}
                onChange={(e) => set("city", e.target.value)}
              />
            </Field>
          </div>
          <Field label="UF" htmlFor="dc-uf" hint={hint("state")}>
            <select
              id="dc-uf"
              className={inputClass}
              required
              value={form.state}
              onChange={(e) => set("state", e.target.value)}
            >
              <option value="">—</option>
              {BR_STATES.map((uf) => (
                <option key={uf.uf} value={uf.uf}>
                  {uf.uf}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Section>
      {error ? <Alerta>{error}</Alerta> : null}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? "Salvando…" : "Salvar e continuar para o pagamento"}
      </Button>
    </form>
  );
}

function DadosTitular({
  contact,
  email,
}: {
  contact: CheckoutContact;
  email: string;
}) {
  return (
    <Section title="Titular" step={1}>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className={labelClass}>Nome</dt>
          <dd>{contact.fullName ?? "—"}</dd>
        </div>
        <div>
          <dt className={labelClass}>E-mail</dt>
          <dd>{email || "—"}</dd>
        </div>
        <div>
          <dt className={labelClass}>
            {contact.personType === "PJ" ? "CNPJ" : "CPF"}
          </dt>
          <dd>{contact.documentMasked ?? "—"}</dd>
        </div>
        <div>
          <dt className={labelClass}>Endereço</dt>
          <dd>
            {[contact.streetName, contact.streetNumber]
              .filter(Boolean)
              .join(", ") || "—"}
            {contact.city ? ` · ${contact.city}/${contact.state ?? ""}` : ""}
          </dd>
        </div>
      </dl>
    </Section>
  );
}

function Sucesso({ planLabel }: { planLabel: string }) {
  return (
    <Card className="border-emerald-200 bg-white text-zinc-900 shadow-sm">
      <CardContent className="space-y-4 pt-6">
        <div>
          <h2 className="text-lg font-semibold text-emerald-700">
            Pagamento confirmado
          </h2>
          <p className="mt-1 text-sm text-zinc-700">
            Sua assinatura do LegisPro ({planLabel}) está ativa. Enviamos o
            acesso ao LegisPro para o seu e-mail — confira também a caixa de
            spam.
          </p>
        </div>
        <AbrirLegispro />
        <Alerta tone="info">
          Proteja a sua conta: ative a verificação em duas etapas em{" "}
          <a href="/conta/seguranca" className="font-medium underline">
            Segurança da conta
          </a>
          . Ela passa a ser exigida para estorno, troca de forma de pagamento e
          mudança de plano.
        </Alerta>
      </CardContent>
    </Card>
  );
}
