"use client";

/**
 * Teste grátis do LegisPro (Feature-074.3): e-mail e senha → código do e-mail
 * → "Estamos preparando seu escritório" → pronto, com a data final e o botão
 * para entrar. Sem plano, data de nascimento, OAB, CPF, endereço ou tela de
 * pagamento. Quem concede é o servidor: a política do teste é conferida no
 * cadastro e de novo na concessão; esta tela só mostra o que ele responde.
 *
 * Reaproveita do checkout a fase do código, os campos e os avisos; a compra
 * ("Assinar") continua separada, em `/assinar` → `/checkout`.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { SocialSignInButtons } from "@frontend/components/ui/SocialSignInButtons";
import type { PublicSocialProvider } from "@backend/lib/auth/social/providers";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { AbrirLegispro } from "@frontend/components/flow/AbrirLegispro";
import { post } from "@frontend/components/flow/billing-client";
import {
  EMPTY_MAIORIDADE,
  MaioridadeCampos,
  maioridadeCompleta,
  maioridadePayload,
  type MaioridadeValue,
} from "@frontend/components/forms/MaioridadeCampos";
import {
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "@backend/lib/saas-signup/terms";
import {
  formatTrialEnd,
  LEGISPRO_EXAMPLE_URL,
  LEGISPRO_PLANS_URL,
} from "@backend/lib/saas-signup/trial-copy";
import type { AgreementOffer } from "@backend/lib/saas-agreements/join";
import {
  EMPTY_CONVENIO,
  ConvenioCampos,
  convenioCompleto,
  convenioPayload,
  type ConvenioDados,
} from "./Convenio";
import { checkoutErrorMessage } from "./checkout-messages";
import { trackLegisproStartTrial } from "./legispro-funnel";
import { COOKIE_CONSENT_CHANGE_EVENT } from "@backend/lib/tracking/cookieConsent";
import {
  Alerta,
  CodigoFase,
  Field,
  Section,
  failureOf,
  inputClass,
} from "./CheckoutLegispro";

export type TesteFase =
  "conta" | "codigo" | "convenio" | "preparando" | "pronto";

export interface TesteLegisproProps {
  initial: TesteFase;
  email?: string;
  /** Fim do teste já concedido (ISO), quando a fase inicial é "pronto". */
  endsAt?: string | null;
  /** Feature-076.7: provedores ligados (do servidor); vazio = sem botões. */
  socialProviders?: readonly PublicSocialProvider[];
  /** Feature-078: convênio do link, com dias grátis e aceitando adesão. */
  convenio?: AgreementOffer | null;
  /** Código informado que não muda o teste (motivo para a pessoa). */
  convenioNotice?: string | null;
}

/** Resumo do convênio: "30 dias grátis e 25% de desconto por 24 meses". */
function beneficios(offer: AgreementOffer): string {
  return [
    offer.trialDays ? `${offer.trialDays} dias grátis` : null,
    offer.discount ? `${offer.discount} ao assinar` : null,
  ]
    .filter(Boolean)
    .join(" e ");
}

/** Feature-078: mostra o convênio do link ou o campo para informar o código. */
function ConvenioNaConta({
  convenio,
  notice,
}: {
  convenio: AgreementOffer | null;
  notice: string | null;
}) {
  if (convenio) {
    return (
      <Alerta tone="ok">
        <strong>Convênio {convenio.partnerName}:</strong> {beneficios(convenio)}
        . Pedimos os dados do convênio depois da confirmação do e-mail.{" "}
        <a href="/testar?convenio=" className="font-medium underline">
          Remover convênio
        </a>
      </Alerta>
    );
  }
  return (
    <div className="space-y-2">
      {notice ? <Alerta tone="info">{notice}</Alerta> : null}
      <details className="rounded-lg border border-zinc-200 bg-white px-4 py-2 text-sm text-zinc-800">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium">
          Tenho um convênio
        </summary>
        <form action="/testar" method="get" className="flex gap-2 pb-2">
          <label htmlFor="teste-convenio" className="sr-only">
            Código do convênio
          </label>
          <input
            id="teste-convenio"
            name="convenio"
            required
            minLength={3}
            maxLength={30}
            autoComplete="off"
            placeholder="Código do convênio"
            className={`${inputClass} min-h-11 uppercase`}
          />
          <button
            type="submit"
            className="min-h-11 shrink-0 rounded-lg border border-zinc-300 px-3 text-sm"
          >
            Usar
          </button>
        </form>
      </details>
    </div>
  );
}

/**
 * Feature-078: dados que o convênio exige, antes de criar o escritório. O
 * servidor confere tudo na concessão; recusa volta para cá sem criar nada.
 */
function ConvenioFase({
  offer,
  dados,
  error,
  onChange,
  onConfirm,
  onSkip,
}: {
  offer: AgreementOffer;
  dados: ConvenioDados;
  error: string | null;
  onChange: (dados: ConvenioDados) => void;
  onConfirm: () => void;
  onSkip: () => void;
}) {
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (convenioCompleto(offer.requirements, dados)) onConfirm();
      }}
    >
      <Section title={`Convênio ${offer.partnerName}`} step={2}>
        <p className="text-sm text-zinc-700">
          Você recebe {beneficios(offer)}.
          {offer.needsApproval
            ? " Os dias grátis valem na hora. O desconto começa depois que conferirmos os seus dados."
            : ""}
        </p>
        <ConvenioCampos
          idPrefix="teste-convenio"
          requirements={offer.requirements}
          value={dados}
          onChange={onChange}
        />
        {error ? <Alerta>{error}</Alerta> : null}
        <Button
          type="submit"
          className="min-h-11 w-full"
          disabled={!convenioCompleto(offer.requirements, dados)}
        >
          Usar o convênio e começar
        </Button>
        <button
          type="button"
          onClick={onSkip}
          className="min-h-11 w-full text-sm text-zinc-600 underline"
        >
          Seguir com o teste padrão, sem convênio
        </button>
        <p className="text-xs text-zinc-500">
          Sem o convênio agora, os dias grátis dele não podem ser incluídos
          depois.
        </p>
      </Section>
    </form>
  );
}

/** Feature-076.7: o cadastro com Google é este mesmo teste (076.5). */
const SOCIAL_TRIAL = {
  cadastro: { produto: "erp_juridico", intencao: "teste" as const },
};

const HERE = "/checkout?intencao=teste";
const POLL_MS = 3_000;
const POLL_MAX = 6;

interface OfficeView {
  stage: "needs_provision" | "preparing" | "ready";
  endsAt: string | null;
}

/** Teste indisponível: explica e mantém o exemplo e a compra à mão. */
function Indisponivel({ message }: { message: string }) {
  return (
    <div className="space-y-3">
      <Alerta tone="info">{message}</Alerta>
      <div className="flex flex-col gap-2 sm:flex-row">
        <a
          href={LEGISPRO_EXAMPLE_URL}
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-navy-600 px-4 text-sm font-medium text-white"
        >
          Ver exemplo de publicação
        </a>
        <a
          href={LEGISPRO_PLANS_URL}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-zinc-300 px-4 text-sm font-medium text-zinc-800"
        >
          Ver planos
        </a>
      </div>
    </div>
  );
}

function ContaTeste({
  onSent,
  socialProviders = [],
}: {
  onSent: (email: string) => void;
  socialProviders?: readonly PublicSocialProvider[];
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [accept, setAccept] = useState(false);
  const [maioridade, setMaioridade] =
    useState<MaioridadeValue>(EMPTY_MAIORIDADE);
  const [siteKey, setSiteKey] = useState<string | null | undefined>(undefined);
  const [token, setToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const onToken = useCallback((t: string) => setToken(t), []);

  useEffect(() => {
    fetch("/api/turnstile")
      .then((r) => (r.ok ? r.json() : { siteKey: null }))
      .then((b: { siteKey?: string | null }) => setSiteKey(b.siteKey ?? null))
      .catch(() => setSiteKey(null));
  }, []);

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const ready =
    accept &&
    maioridadeCompleta(maioridade, "hidden") &&
    (siteKey === null || (Boolean(siteKey) && Boolean(token)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!emailOk) {
      setError("Informe um e-mail válido.");
      return;
    }
    if (password.length < 8) {
      setError("A senha precisa ter pelo menos 8 caracteres.");
      return;
    }
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    const res = await post<{
      ok?: boolean;
      code?: string;
      error?: string;
      trialUnavailable?: boolean;
    }>("/api/auth/cadastro", {
      email,
      password,
      turnstileToken: token || undefined,
      produto: "erp_juridico",
      intencao: "teste",
      acceptTerms: true,
      termsVersion: SIGNUP_TERMS_VERSION,
      privacyVersion: SIGNUP_PRIVACY_VERSION,
      ...maioridadePayload(maioridade, "hidden"),
    });
    setBusy(false);
    if (res.ok) {
      onSent(email);
      return;
    }
    if (res.data?.trialUnavailable) {
      setUnavailable(
        res.data.error ?? "O teste grátis não está disponível agora.",
      );
      return;
    }
    setError(checkoutErrorMessage(failureOf(res)));
    if (res.data?.code?.startsWith("TURNSTILE_")) {
      setToken("");
      setResetKey((k) => k + 1);
    }
  }

  if (unavailable) return <Indisponivel message={unavailable} />;

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Section title="Crie sua conta" step={1}>
        {/* Feature-076.7: termos, maioridade e Turnstile do cadastro com
            Google ficam na tela seguinte (/cadastro/social), no servidor. */}
        <SocialSignInButtons
          providers={socialProviders}
          request={SOCIAL_TRIAL}
          variant="light"
          divider="ou crie com e-mail e senha"
        />
        <Field label="E-mail" htmlFor="teste-email">
          <input
            id="teste-email"
            type="email"
            autoComplete="email"
            inputMode="email"
            className={`${inputClass} min-h-11`}
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field
          label="Senha"
          htmlFor="teste-senha"
          hint="Mínimo de 8 caracteres."
        >
          <div className="flex gap-2">
            <input
              id="teste-senha"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              className={`${inputClass} min-h-11`}
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              aria-pressed={showPassword}
              aria-controls="teste-senha"
              onClick={() => setShowPassword((v) => !v)}
              className="min-h-11 shrink-0 rounded-lg border border-zinc-300 px-3 text-sm text-zinc-700"
            >
              {showPassword ? "Ocultar" : "Mostrar"}
            </button>
          </div>
        </Field>
        <MaioridadeCampos
          idPrefix="teste"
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
      {error ? <Alerta>{error}</Alerta> : null}
      <Button
        type="submit"
        className="min-h-11 w-full"
        disabled={busy || !ready}
      >
        {busy ? "Enviando…" : "Começar o teste grátis"}
      </Button>
      <p className="text-center text-sm text-zinc-600">
        Sem cartão e sem cobrança. Já tem conta?{" "}
        <a
          href={`/login?next=${encodeURIComponent(HERE)}`}
          className="inline-flex min-h-11 items-center underline"
        >
          Entrar
        </a>{" "}
        ·{" "}
        <a
          href="/recuperar-senha"
          className="inline-flex min-h-11 items-center underline"
        >
          Esqueci a senha
        </a>
      </p>
    </form>
  );
}

function Preparando({
  onReady,
  convenio,
  onConvenioRefused,
}: {
  onReady: (endsAt: string | null) => void;
  convenio: Record<string, string> | null;
  onConvenioRefused: (message: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const started = useRef(false);

  const poll = useCallback(async () => {
    for (let i = 0; i < POLL_MAX; i++) {
      const res = await fetch("/api/auth/cadastro/teste", {
        headers: { Accept: "application/json" },
      }).catch(() => null);
      const view = (await res?.json().catch(() => null)) as OfficeView | null;
      if (view?.stage === "ready") {
        onReady(view.endsAt);
        return;
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    setSlow(true);
  }, [onReady]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const res = await post<{ ok?: boolean; error?: string; code?: string }>(
        "/api/auth/cadastro/concluir",
        { action: "provision_trial", ...(convenio ? { convenio } : {}) },
      );
      if (!res.ok) {
        if (res.data?.code === "AGREEMENT_REFUSED") {
          onConvenioRefused(
            res.data.error ?? "Não foi possível usar o convênio.",
          );
          return;
        }
        if (res.status === 409) {
          setUnavailable(
            res.data?.error ?? "O teste grátis não está disponível agora.",
          );
        } else {
          setError(checkoutErrorMessage(failureOf(res)));
        }
        return;
      }
      await poll();
    })();
    // Roda uma vez por montagem (`started`).
  }, [poll, convenio, onConvenioRefused]);

  async function retry() {
    setRetrying(true);
    setError(null);
    const res = await post<OfficeView & { error?: string }>(
      "/api/auth/cadastro/teste",
      {},
    );
    setRetrying(false);
    if (res.ok && res.data?.stage === "ready") {
      onReady(res.data.endsAt);
      return;
    }
    if (!res.ok) setError(res.data?.error ?? "Ainda não deu. Tente de novo.");
  }

  if (unavailable) return <Indisponivel message={unavailable} />;
  return (
    <Section title="Estamos preparando seu escritório" step={2}>
      <p role="status" className="text-sm text-zinc-700">
        Isso costuma levar poucos segundos. Nada é cobrado.
      </p>
      {error ? <Alerta>{error}</Alerta> : null}
      {slow || error ? (
        <div className="space-y-2">
          <p className="text-sm text-zinc-600">
            Está demorando mais que o normal. Seu teste está garantido e você
            pode tentar de novo agora ou voltar mais tarde a esta página.
          </p>
          <Button
            type="button"
            className="min-h-11"
            disabled={retrying}
            onClick={() => void retry()}
          >
            {retrying ? "Tentando…" : "Tentar de novo"}
          </Button>
        </div>
      ) : null}
    </Section>
  );
}

/**
 * Feature-074.6: StartTrial só com a concessão confirmada AGORA pelo servidor
 * (não pela fase da tela), com aceite de marketing, uma vez por concessão.
 */
function useStartTrialMeasure() {
  useEffect(() => {
    let ref: string | null = null;
    const send = () => {
      if (ref) trackLegisproStartTrial(ref);
    };
    fetch("/api/auth/cadastro/teste")
      .then((r) => (r.ok ? r.json() : null))
      .then((view: { stage?: string; trialRef?: string | null } | null) => {
        if (view?.stage === "ready" && view.trialRef) {
          ref = view.trialRef;
          send();
        }
      })
      .catch(() => undefined);
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, send);
    return () => window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, send);
  }, []);
}

function Pronto({
  endsAt,
  aviso,
}: {
  endsAt: string | null;
  aviso: string | null;
}) {
  useStartTrialMeasure();
  const end = formatTrialEnd(endsAt);
  return (
    <Section title="Seu escritório está pronto" step={3}>
      <p className="text-sm text-zinc-700">
        {end ? (
          <>
            Seu teste grátis vai até <strong>{end}</strong> (horário de
            Brasília). Sem cartão e sem cobrança automática.
          </>
        ) : (
          "Seu teste grátis está ativo. Sem cartão e sem cobrança automática."
        )}
      </p>
      <p className="text-sm text-zinc-700">
        Comece analisando uma publicação de exemplo: o LegisPro mostra o que foi
        encontrado no texto e você decide se vira tarefa.
      </p>
      {aviso ? <Alerta tone="info">{aviso}</Alerta> : null}
      <AbrirLegispro />
      <Alerta tone="info">
        Quando quiser, ative a verificação em duas etapas em{" "}
        <a href="/conta/seguranca" className="font-medium underline">
          Segurança da conta
        </a>
        . Para assinar, escolha um plano em{" "}
        <a href={LEGISPRO_PLANS_URL} className="font-medium underline">
          Planos
        </a>
        : seus dados continuam no mesmo escritório.
      </Alerta>
    </Section>
  );
}

export function TesteLegispro(props: TesteLegisproProps) {
  const [fase, setFase] = useState<TesteFase>(props.initial);
  const [email, setEmail] = useState(props.email ?? "");
  const [endsAt, setEndsAt] = useState<string | null>(props.endsAt ?? null);
  const onReady = useCallback((end: string | null) => {
    setEndsAt(end);
    setFase("pronto");
  }, []);
  // Feature-078: dados ficam só na memória da tela, para corrigir um erro.
  const offer = props.convenio ?? null;
  const [dados, setDados] = useState<ConvenioDados>(EMPTY_CONVENIO);
  const [usar, setUsar] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);
  const onConvenioRefused = useCallback((message: string) => {
    setRecusa(message);
    setUsar(false);
    setFase("convenio");
  }, []);
  const payload = useMemo(
    () =>
      usar && offer
        ? convenioPayload(offer.code, offer.requirements, dados)
        : null,
    [usar, offer, dados],
  );

  return (
    <div className="mx-auto max-w-xl space-y-4">
      {fase === "conta" ? (
        <ConvenioNaConta
          convenio={offer}
          notice={props.convenioNotice ?? null}
        />
      ) : null}
      {fase === "conta" ? (
        <ContaTeste
          socialProviders={props.socialProviders}
          onSent={(mail) => {
            setEmail(mail);
            setFase("codigo");
          }}
        />
      ) : null}
      {fase === "codigo" ? (
        <CodigoFase
          email={email}
          loginUrl={`/login?next=${encodeURIComponent(HERE)}`}
          loginMessage="E-mail confirmado. Entre com o seu e-mail e senha para continuar o teste grátis."
          onSession={() => setFase(offer ? "convenio" : "preparando")}
          onChangeEmail={() => setFase("conta")}
        />
      ) : null}
      {fase === "convenio" && offer ? (
        <ConvenioFase
          offer={offer}
          dados={dados}
          error={recusa}
          onChange={setDados}
          onConfirm={() => {
            setRecusa(null);
            setUsar(true);
            setFase("preparando");
          }}
          onSkip={() => {
            setUsar(false);
            setFase("preparando");
          }}
        />
      ) : null}
      {fase === "preparando" ? (
        <Preparando
          onReady={onReady}
          convenio={payload}
          onConvenioRefused={onConvenioRefused}
        />
      ) : null}
      {fase === "pronto" ? (
        <Pronto
          endsAt={endsAt}
          aviso={
            usar && offer?.discount
              ? offer.needsApproval
                ? `O desconto do convênio ${offer.partnerName} está em análise. Avisamos por e-mail quando for aprovado.`
                : `O desconto do convênio ${offer.partnerName} já vale quando você assinar.`
              : null
          }
        />
      ) : null}
    </div>
  );
}
