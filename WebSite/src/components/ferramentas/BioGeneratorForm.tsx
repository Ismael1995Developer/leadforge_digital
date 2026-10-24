"use client";

/**
 * Mini-gerador de bio embutido na home (BioGeneratorSection). A IA só é
 * chamada depois de pagar: sem créditos, o servidor devolve um exemplo
 * genérico curado por nicho (grátis, sem custo de IA) — ao pagar (checkout
 * reaproveitado, reference = token do visitante), o servidor concede 3
 * créditos e já gera a bio REAL do visitante com 1 deles. Anti-bot via
 * Cloudflare Turnstile (opcional — só aparece se configurado no servidor).
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, Loader2 } from "lucide-react";
import {
  CheckoutBrick,
  type CheckoutResult,
} from "@website/components/pagamentos/CheckoutBrick";
import { ThreeDsChallenge } from "@website/components/pagamentos/ThreeDsChallenge";
import { PendingPayment } from "@website/components/pagamentos/PendingPayment";
import { TurnstileWidget } from "@frontend/components/TurnstileWidget";
import { maskPhone } from "@backend/lib/shared/masks";
import type { BioGoal, BioStyle } from "@backend/lib/bio-ai/types";
import type { BioNiche } from "@backend/lib/bio-instagram/types";

const VISITOR_KEY = "lf_bio_visitor";

interface ExampleData {
  niche: BioNiche;
  label: string;
  bios: {
    variants: { label: string; text: string }[];
    emojiSuggestions: string[];
    ctaSuggestion: string;
  };
  nextPrice: number;
}

function brl(n: number): string {
  return `R$ ${n.toFixed(2).replace(".", ",")}`;
}

/** `crypto.randomUUID()` só existe em contexto seguro (HTTPS ou localhost) —
 *  acessar o dev server por IP de rede local via HTTP faz `randomUUID` vir
 *  `undefined` mesmo com `crypto` presente. Fallback só entra nesse caso;
 *  não é um segredo, só um identificador local pro visitante no localStorage. */
function generateVisitorId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function loadVisitorToken(): string {
  if (typeof window === "undefined") return "";
  let v = window.localStorage.getItem(VISITOR_KEY);
  if (!v) {
    v = generateVisitorId();
    window.localStorage.setItem(VISITOR_KEY, v);
  }
  return v;
}

const NICHE_OPTIONS: { value: BioNiche; label: string }[] = [
  { value: "advocacia", label: "Advocacia" },
  { value: "beleza", label: "Beleza e Estética" },
  { value: "fitness", label: "Fitness e Saúde" },
  { value: "consultoria", label: "Consultoria e Serviços" },
  { value: "geral", label: "Outro / Geral" },
];

const GOAL_OPTIONS: { value: BioGoal; label: string }[] = [
  { value: "vender_mais", label: "Vender mais" },
  { value: "seguidores", label: "Ganhar seguidores" },
  { value: "autoridade", label: "Gerar autoridade" },
  { value: "contatos", label: "Receber contatos" },
];

const STYLE_OPTIONS: { value: BioStyle; label: string }[] = [
  { value: "profissional", label: "Profissional" },
  { value: "criativa", label: "Criativa" },
  { value: "direta", label: "Direta" },
  { value: "elegante", label: "Elegante" },
];

const inputCls =
  "w-full rounded-lg border border-navy-200 bg-white px-3 py-2.5 text-sm text-navy-900 placeholder:text-navy-400 focus:border-orange-400 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-800/80";

function ChipGroup<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
            value === o.value
              ? "border-orange-400 bg-orange-500/10 text-orange-600"
              : "border-navy-200 text-navy-800/80 hover:border-orange-300"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

type Step = "form" | "example" | "paywall";

export function BioGeneratorForm() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("form");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [visitorToken, setVisitorToken] = useState("");
  useEffect(() => {
    setVisitorToken(loadVisitorToken());
  }, []);

  // Anti-bot (Cloudflare Turnstile) — null = desligado no servidor.
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState("");
  useEffect(() => {
    fetch("/api/turnstile")
      .then((r) => (r.ok ? r.json() : { siteKey: null }))
      .then((j) => setTurnstileSiteKey(j.siteKey ?? null))
      .catch(() => setTurnstileSiteKey(null));
  }, []);

  const [handle, setHandle] = useState("");
  const [activity, setActivity] = useState("");
  const [audience, setAudience] = useState("");
  const [goal, setGoal] = useState<BioGoal | null>(null);
  const [style, setStyle] = useState<BioStyle | null>(null);
  const [niche, setNiche] = useState<BioNiche | null>(null);
  const [website, setWebsite] = useState(""); // honeypot

  const [example, setExample] = useState<ExampleData | null>(null);

  // Checkout do pacote de créditos
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactWhatsapp, setContactWhatsapp] = useState("");
  const [consent, setConsent] = useState(false);
  const [checkoutStarted, setCheckoutStarted] = useState(false);
  const [checkoutResult, setCheckoutResult] = useState<CheckoutResult | null>(
    null,
  );

  const submitGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal || !style || !niche) {
      setError("Escolha o segmento, o objetivo e o estilo da sua bio.");
      return;
    }
    if (!visitorToken) {
      setError("Aguarde um instante e tente novamente.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/public/ferramentas/bio-instagram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visitorToken,
          niche,
          handle,
          activity,
          audience,
          goal,
          style,
          website,
          turnstileToken: turnstileToken || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok)
        throw new Error(json.error || "Não foi possível gerar sua bio.");

      if (json.status === "unlocked") {
        router.push(`/ferramentas/bio-instagram/resultado/${json.token}`);
        return;
      }

      setExample(json as ExampleData);
      setStep("example");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao gerar sua bio.");
    } finally {
      setLoading(false);
    }
  };

  const finalizeUnlock = async (paymentId: string) => {
    setError(null);
    try {
      const res = await fetch(
        "/api/public/ferramentas/bio-instagram/desbloquear",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            visitorToken,
            paymentId,
            handle,
            activity,
            audience,
            goal,
            style,
            contactName,
            contactEmail,
            contactWhatsapp,
            consent,
          }),
        },
      );
      const json = await res.json();
      if (!res.ok || !json.token) {
        throw new Error(json.error || "Não conseguimos gerar sua bio agora.");
      }
      router.push(`/ferramentas/bio-instagram/resultado/${json.token}`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Pagamento aprovado, mas houve um erro ao gerar sua bio.",
      );
    }
  };

  const handleCheckoutResult = (result: CheckoutResult) => {
    setCheckoutResult(result);
    if (result.ok && result.status === "approved" && result.id) {
      void finalizeUnlock(result.id);
    }
  };

  const backToForm = () => {
    setStep("form");
    setExample(null);
    setCheckoutStarted(false);
    setCheckoutResult(null);
  };

  if (step === "paywall" && example) {
    return (
      <div className="rounded-2xl border border-navy-200 bg-white p-6 shadow-xl sm:p-8">
        <p className="text-sm font-semibold text-orange-600">
          Desbloqueie a sua bio de verdade
        </p>
        <h3 className="mt-2 text-lg font-bold text-navy-900">
          Gere a bio personalizada com os SEUS dados
        </h3>
        <p className="mt-1 text-sm text-navy-800/80">
          Você acabou de ver um exemplo genérico. Pague{" "}
          <strong>{brl(example.nextPrice)}</strong> e a IA gera 3 versões reais
          e personalizadas pra você — já com mais 2 créditos pra gerar de novo
          depois, sem pagar de novo.
        </p>

        {!checkoutStarted ? (
          <div className="mt-5 space-y-3">
            <div>
              <label className={labelCls} htmlFor="contactEmail">
                Seu e-mail *
              </label>
              <input
                id="contactEmail"
                type="email"
                className={inputCls}
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                required
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="contactName">
                Seu nome (opcional)
              </label>
              <input
                id="contactName"
                className={inputCls}
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="contactWhatsapp">
                WhatsApp (opcional)
              </label>
              <input
                id="contactWhatsapp"
                className={inputCls}
                placeholder="(54) 99999-9999"
                value={contactWhatsapp}
                onChange={(e) => setContactWhatsapp(maskPhone(e.target.value))}
              />
            </div>
            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-navy-800/80">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-orange-500"
              />
              <span>
                Aceito receber contato da LeadForge Digital sobre outros
                serviços (opcional).
              </span>
            </label>

            <div className="flex items-center justify-between rounded-lg border border-navy-200 p-3">
              <span className="text-sm text-navy-800/80">
                Bio real + 3 créditos
              </span>
              <span className="text-lg font-bold text-navy-900">
                {brl(example.nextPrice)}
              </span>
            </div>

            {error && (
              <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-600">
                {error}
              </p>
            )}

            <button
              type="button"
              disabled={!contactEmail}
              onClick={() => setCheckoutStarted(true)}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-3 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.02] disabled:opacity-60"
            >
              Continuar para pagamento
            </button>
            <button
              type="button"
              onClick={() => setStep("example")}
              className="mx-auto block text-xs font-medium text-navy-800/50 hover:text-navy-900"
            >
              Voltar
            </button>
          </div>
        ) : (
          <div className="mt-5">
            {checkoutResult?.ok && checkoutResult.threeDs?.url && (
              <ThreeDsChallenge
                url={checkoutResult.threeDs.url}
                paymentId={checkoutResult.id ?? ""}
                onResolved={(r) => {
                  if (r.status === "approved" && checkoutResult.id) {
                    void finalizeUnlock(checkoutResult.id);
                    return;
                  }
                  setCheckoutResult((prev) =>
                    prev
                      ? {
                          ...prev,
                          status: r.status,
                          statusDetail: r.statusDetail,
                          method: r.method ?? prev.method,
                          threeDs: null,
                        }
                      : prev,
                  );
                }}
                onTimeout={() =>
                  setCheckoutResult((prev) =>
                    prev
                      ? {
                          ...prev,
                          status: "rejected",
                          statusDetail: "3ds_timeout",
                        }
                      : prev,
                  )
                }
              />
            )}

            {!checkoutResult && (
              <CheckoutBrick
                amount={example.nextPrice}
                description="Gerador de Bio Instagram — bio real + créditos"
                reference={visitorToken}
                space="marketing"
                payerEmail={contactEmail}
                payerName={contactName}
                payerPhone={contactWhatsapp}
                onResult={handleCheckoutResult}
              />
            )}

            {checkoutResult?.ok &&
              checkoutResult.status === "pending" &&
              checkoutResult.id && (
                <PendingPayment
                  qrCodeBase64={checkoutResult.pix?.qrCodeBase64}
                  qrCode={checkoutResult.pix?.qrCode}
                  paymentId={checkoutResult.id}
                  onConfirmed={(r) => {
                    if (r.status === "approved" && checkoutResult.id) {
                      void finalizeUnlock(checkoutResult.id);
                      return;
                    }
                    setCheckoutResult((prev) =>
                      prev
                        ? {
                            ...prev,
                            status: r.status,
                            statusDetail: r.statusDetail,
                            method: r.method ?? prev.method,
                          }
                        : prev,
                    );
                  }}
                />
              )}

            {error && (
              <p className="mt-3 rounded-lg bg-red-500/10 p-3 text-sm text-red-600">
                {error}
              </p>
            )}

            {checkoutResult &&
              (!checkoutResult.ok ||
                (checkoutResult.status &&
                  !["pending", "approved"].includes(checkoutResult.status) &&
                  !checkoutResult.threeDs)) && (
                <div className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600">
                  {checkoutResult.error ||
                    "Pagamento não aprovado. Tente outro cartão."}
                  <button
                    type="button"
                    onClick={() => setCheckoutResult(null)}
                    className="mt-2 block font-medium underline"
                  >
                    Tentar novamente
                  </button>
                </div>
              )}
          </div>
        )}
      </div>
    );
  }

  if (step === "example" && example) {
    return (
      <div className="rounded-2xl border border-navy-200 bg-white p-6 shadow-xl sm:p-8">
        <p className="text-sm font-semibold text-emerald-600">
          Exemplo · {example.label}
        </p>
        <p className="mt-1 text-xs text-navy-800/60">
          Isto é um exemplo genérico do segmento — a sua bio real vem
          personalizada com os dados que você preencheu.
        </p>

        <div
          className="mt-3 select-none space-y-3 rounded-lg bg-navy-950/[0.03] p-4"
          onCopy={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {example.bios.variants.map((v) => (
            <div key={v.label}>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-orange-500">
                {v.label}
              </p>
              <p className="whitespace-pre-line text-sm text-navy-900">
                {v.text}
              </p>
            </div>
          ))}
        </div>

        <p className="mt-5 text-center text-sm text-navy-800/80">
          Gostou do estilo? Gere a SUA bio real por apenas{" "}
          <strong className="text-navy-900">{brl(example.nextPrice)}</strong>.
        </p>
        <button
          type="button"
          onClick={() => setStep("paywall")}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-3 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.02]"
        >
          🔓 Gerar minha bio real
        </button>
        <p className="mt-2 text-center text-xs text-navy-800/50">
          Pix ou cartão · Inclui mais 2 créditos pra gerar de novo
        </p>
        <button
          type="button"
          onClick={backToForm}
          className="mx-auto mt-4 block text-xs font-medium text-navy-800/50 hover:text-navy-900"
        >
          Voltar ao formulário
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={submitGenerate}
      className="rounded-2xl border border-navy-200 bg-white p-6 shadow-xl sm:p-8"
    >
      <div className="mb-4">
        <label className={labelCls} htmlFor="handle">
          Qual é o seu nome ou @ do Instagram?
        </label>
        <input
          id="handle"
          className={inputCls}
          placeholder="@seuperfil"
          value={handle}
          onChange={(e) => setHandle(e.target.value)}
        />
      </div>

      <div className="mb-4">
        <label className={labelCls} htmlFor="activity">
          O que você faz? *
        </label>
        <input
          id="activity"
          className={inputCls}
          placeholder="Ex.: Advogada especialista em Direito de Família"
          value={activity}
          onChange={(e) => setActivity(e.target.value)}
          required
        />
      </div>

      <div className="mb-4">
        <label className={labelCls} htmlFor="audience">
          Qual é o seu público?
        </label>
        <input
          id="audience"
          className={inputCls}
          placeholder="Ex.: Mulheres que precisam de orientação jurídica"
          value={audience}
          onChange={(e) => setAudience(e.target.value)}
        />
      </div>

      <div className="mb-4">
        <p className={labelCls}>Qual o segmento do seu negócio? *</p>
        <ChipGroup options={NICHE_OPTIONS} value={niche} onChange={setNiche} />
      </div>

      <div className="mb-4">
        <p className={labelCls}>Qual seu principal objetivo? *</p>
        <ChipGroup options={GOAL_OPTIONS} value={goal} onChange={setGoal} />
      </div>

      <div className="mb-5">
        <p className={labelCls}>Escolha o estilo da sua bio *</p>
        <ChipGroup options={STYLE_OPTIONS} value={style} onChange={setStyle} />
      </div>

      {/* honeypot anti-bot — escondido */}
      <input
        type="text"
        tabIndex={-1}
        autoComplete="off"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        className="hidden"
        aria-hidden="true"
      />

      {turnstileSiteKey && (
        <div className="mb-4">
          <TurnstileWidget
            siteKey={turnstileSiteKey}
            onToken={setTurnstileToken}
          />
        </div>
      )}

      {error && (
        <p className="mb-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-600">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={loading}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-3 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.02] disabled:opacity-60"
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Gerando...
          </>
        ) : (
          <>
            <Sparkles className="h-4 w-4" />
            Gerar minha bio com IA
          </>
        )}
      </button>
      <p className="mt-3 text-center text-xs text-slate-600">
        Veja um exemplo grátis do seu segmento.
      </p>
    </form>
  );
}
