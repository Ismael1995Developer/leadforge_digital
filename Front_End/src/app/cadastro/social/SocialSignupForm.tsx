"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";

import { Button } from "@/components/ui/Button";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { post } from "@frontend/components/flow/billing-client";
import {
  EMPTY_MAIORIDADE,
  MaioridadeCampos,
  maioridadeCompleta,
  maioridadePayload,
  type MaioridadeValue,
} from "@frontend/components/forms/MaioridadeCampos";
import {
  Alerta,
  Field,
  Section,
  inputClass,
} from "@frontend/components/checkout/CheckoutLegispro";
import {
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "@backend/lib/saas-signup/terms";

const PROVIDER_LABEL = { google: "Google", microsoft: "Microsoft" } as const;
const GENERIC = "Não foi possível concluir o cadastro. Tente de novo.";
const SESSION_FAILED =
  "Sua conta foi criada, mas não conseguimos abrir a sessão. Entre pela tela de login com o mesmo botão.";

type Step = "form" | "codigo" | "entrando";

interface Reply {
  ok?: boolean;
  step?: "codigo" | "entrar";
  next?: string;
  email?: string;
  error?: string;
  code?: string;
  expired?: boolean;
  existing?: boolean;
  needsEmail?: boolean;
  trialUnavailable?: boolean;
}

/**
 * Feature-076.5 — cadastro com Google ou Microsoft: termos, maioridade e
 * Turnstile, sem senha. Quando o provedor não comprova o e-mail, o servidor
 * manda um código e a conta só nasce com ele. Quem decide é o servidor; a
 * tela só mostra o que ele responde.
 */
export function SocialSignupForm({
  provider,
  providerEmail,
  emailProven,
  name,
  codeEmail,
}: {
  provider: "google" | "microsoft";
  providerEmail: string | null;
  emailProven: boolean;
  name: string | null;
  /** Código já enviado nesta tentativa (recarregou a página). */
  codeEmail: string | null;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("form");
  const [typedEmail, setTypedEmail] = useState(codeEmail ?? "");
  const [organizationName, setOrganizationName] = useState("");
  const [accept, setAccept] = useState(false);
  const [maioridade, setMaioridade] =
    useState<MaioridadeValue>(EMPTY_MAIORIDADE);
  const [siteKey, setSiteKey] = useState<string | null | undefined>(undefined);
  const [token, setToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const onToken = useCallback((t: string) => setToken(t), []);

  useEffect(() => {
    fetch("/api/turnstile")
      .then((r) => (r.ok ? r.json() : { siteKey: null }))
      .then((b: { siteKey?: string | null }) => setSiteKey(b.siteKey ?? null))
      .catch(() => setSiteKey(null));
  }, []);

  const label = PROVIDER_LABEL[provider];
  const ready =
    accept &&
    maioridadeCompleta(maioridade, "hidden") &&
    (providerEmail !== null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typedEmail)) &&
    (siteKey === null || (Boolean(siteKey) && Boolean(token)));

  function payload(extra: Record<string, unknown> = {}) {
    return {
      ...(organizationName.trim()
        ? { organizationName: organizationName.trim() }
        : {}),
      ...(providerEmail === null ? { email: typedEmail.trim() } : {}),
      acceptTerms: true,
      termsVersion: SIGNUP_TERMS_VERSION,
      privacyVersion: SIGNUP_PRIVACY_VERSION,
      ...maioridadePayload(maioridade, "hidden"),
      ...extra,
    };
  }

  async function enter(next: string) {
    setStep("entrando");
    const result = await signIn("social-ticket", {
      stayConnected: "true",
      redirect: false,
    });
    if (result?.error) {
      setBlocked(SESSION_FAILED);
      return;
    }
    router.push(next);
  }

  function handle(res: { ok: boolean; data: Reply | null }) {
    const data = res.data;
    if (res.ok && data?.step === "entrar") {
      void enter(data.next ?? "/cadastro/painel");
      return;
    }
    if (res.ok && data?.step === "codigo") {
      setSentTo(data.email ?? providerEmail ?? typedEmail);
      setCode("");
      setStep("codigo");
      return;
    }
    if (data?.expired || data?.existing || data?.trialUnavailable) {
      setBlocked(data.error ?? GENERIC);
      return;
    }
    setError(data?.error ?? GENERIC);
    if (data?.code?.startsWith("TURNSTILE_")) {
      setToken("");
      setResetKey((k) => k + 1);
    }
  }

  async function submitForm(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    const res = await post<Reply>(
      "/api/auth/cadastro/social",
      payload({ turnstileToken: token || undefined }),
    );
    setBusy(false);
    // Token do Turnstile é de uso único: um reenvio pede outro.
    setToken("");
    setResetKey((k) => k + 1);
    handle(res);
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !/^\d{6}$/.test(code)) return;
    setBusy(true);
    setError(null);
    const res = await post<Reply>(
      "/api/auth/cadastro/social",
      payload({ code }),
    );
    setBusy(false);
    handle(res);
  }

  if (blocked) {
    return (
      <div className="space-y-3">
        <Alerta tone="info">{blocked}</Alerta>
        <div className="flex flex-col gap-2 sm:flex-row">
          <a
            href="/login"
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-navy-600 px-4 text-sm font-medium text-white"
          >
            Ir para o login
          </a>
          <Link
            href="/checkout?intencao=teste"
            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-zinc-300 px-4 text-sm font-medium text-zinc-800"
          >
            Voltar ao teste grátis
          </Link>
        </div>
      </div>
    );
  }

  if (step === "entrando") {
    return (
      <p role="status" aria-live="polite" className="text-sm text-zinc-700">
        Conta criada. Abrindo o seu acesso…
      </p>
    );
  }

  if (step === "codigo") {
    return (
      <form onSubmit={submitCode} className="space-y-4" noValidate>
        <Section title="Confirme seu e-mail" step={2}>
          <p role="status" className="text-sm text-zinc-700">
            Se este e-mail puder ser usado no cadastro, enviamos um código de 6
            dígitos para <strong>{sentTo}</strong>. Ele vale por 30 minutos e só
            neste navegador.
          </p>
          <Field label="Código" htmlFor="social-codigo">
            <input
              id="social-codigo"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              className={`${inputClass} min-h-11 tracking-widest`}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          </Field>
        </Section>
        {error ? <Alerta>{error}</Alerta> : null}
        <Button
          type="submit"
          className="min-h-11 w-full"
          disabled={busy || code.length !== 6}
        >
          {busy ? "Conferindo…" : "Confirmar e criar a conta"}
        </Button>
        <button
          type="button"
          className="inline-flex min-h-11 items-center text-sm underline"
          onClick={() => {
            setError(null);
            setStep("form");
          }}
        >
          Não recebeu? Pedir um novo código
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={submitForm} className="space-y-4" noValidate>
      <Section title={`Criar conta com ${label}`} step={1}>
        <div className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-700">
          {name ? <p className="font-medium text-zinc-900">{name}</p> : null}
          {providerEmail ? (
            <p>
              {providerEmail}
              {emailProven ? null : (
                <span className="block text-xs text-zinc-500">
                  Vamos confirmar este e-mail com um código antes de criar a
                  conta.
                </span>
              )}
            </p>
          ) : (
            <p className="text-xs text-zinc-500">
              A conta {label} não informou um e-mail. Digite o seu abaixo: vamos
              confirmá-lo com um código.
            </p>
          )}
        </div>
        {providerEmail === null ? (
          <Field label="E-mail" htmlFor="social-email">
            <input
              id="social-email"
              type="email"
              autoComplete="email"
              inputMode="email"
              className={`${inputClass} min-h-11`}
              required
              value={typedEmail}
              onChange={(e) => setTypedEmail(e.target.value)}
            />
          </Field>
        ) : null}
        <Field
          label="Nome do escritório (opcional)"
          htmlFor="social-org"
          hint="Você pode mudar depois."
        >
          <input
            id="social-org"
            className={`${inputClass} min-h-11`}
            maxLength={120}
            value={organizationName}
            onChange={(e) => setOrganizationName(e.target.value)}
          />
        </Field>
        <MaioridadeCampos
          idPrefix="social"
          value={maioridade}
          onChange={setMaioridade}
          birthDate="hidden"
        />
        <label className="flex items-start gap-2 text-sm text-zinc-700">
          <input
            type="checkbox"
            className="mt-1"
            checked={accept}
            onChange={(e) => setAccept(e.target.checked)}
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
      </Section>
      {codeEmail && !sentTo ? (
        <p role="status" className="text-sm text-zinc-600">
          Já pedimos um código nesta tentativa. Para receber outro, confirme os
          dados e continue.
        </p>
      ) : null}
      {error ? <Alerta>{error}</Alerta> : null}
      <Button
        type="submit"
        className="min-h-11 w-full"
        disabled={busy || !ready}
      >
        {busy ? "Enviando…" : "Começar o teste grátis"}
      </Button>
      <p className="text-center text-sm text-zinc-600">
        Sem senha: você entra sempre com o {label}. Sem cartão e sem cobrança.
      </p>
    </form>
  );
}
