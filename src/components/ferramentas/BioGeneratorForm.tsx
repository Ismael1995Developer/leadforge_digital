"use client";

/**
 * Mini-gerador de bio embutido na home (BioGeneratorSection). Modelo de cota
 * + créditos: cada visitante (identificado por um token anônimo salvo no
 * navegador) tem 3 gerações grátis via IA. Ao esgotar a cota, a próxima
 * tentativa é bloqueada (402) e mostramos o checkout para comprar +3
 * créditos — a compra libera as bios das 3 gerações grátis anteriores.
 * Reaproveita o CheckoutBrick/PendingPayment/ThreeDsChallenge já usados em
 * pagamento/teste; `reference` do pagamento é o token do visitante, não o
 * de uma geração específica.
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, Loader2, Lock } from "lucide-react";
import {
  CheckoutBrick,
  type CheckoutResult,
} from "@/components/pagamentos/CheckoutBrick";
import { ThreeDsChallenge } from "@/components/pagamentos/ThreeDsChallenge";
import { PendingPayment } from "@/components/pagamentos/PendingPayment";
import type { BioGoal, BioStyle } from "@/lib/bio-ai/types";

const VISITOR_KEY = "lf_bio_visitor";
const TOKENS_KEY = "lf_bio_tokens";
const DEFAULT_PRICE = 4.9;

function brl(n: number): string {
  return `R$ ${n.toFixed(2).replace(".", ",")}`;
}

function loadVisitorToken(): string {
  if (typeof window === "undefined") return "";
  let v = window.localStorage.getItem(VISITOR_KEY);
  if (!v) {
    v = crypto.randomUUID();
    window.localStorage.setItem(VISITOR_KEY, v);
  }
  return v;
}

function loadGenTokens(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(TOKENS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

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
const labelCls = "mb-1 block text-xs font-medium text-navy-800/70";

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
              : "border-navy-200 text-navy-800/70 hover:border-orange-300"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

type Step = "form" | "preview" | "paywall" | "credited";

export function BioGeneratorForm() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("form");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [visitorToken, setVisitorToken] = useState("");
  const [genTokens, setGenTokens] = useState<string[]>([]);
  const [nextPrice, setNextPrice] = useState(DEFAULT_PRICE);

  useEffect(() => {
    setVisitorToken(loadVisitorToken());
    setGenTokens(loadGenTokens());
  }, []);

  const [handle, setHandle] = useState("");
  const [activity, setActivity] = useState("");
  const [audience, setAudience] = useState("");
  const [goal, setGoal] = useState<BioGoal | null>(null);
  const [style, setStyle] = useState<BioStyle | null>(null);
  const [website, setWebsite] = useState(""); // honeypot

  const [previewLines, setPreviewLines] = useState<string[]>([]);

  // Checkout do pacote de créditos
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactWhatsapp, setContactWhatsapp] = useState("");
  const [consent, setConsent] = useState(false);
  const [checkoutStarted, setCheckoutStarted] = useState(false);
  const [checkoutResult, setCheckoutResult] = useState<CheckoutResult | null>(
    null,
  );

  const rememberToken = (token: string) => {
    if (!token) return;
    const next = [...genTokens, token];
    setGenTokens(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(TOKENS_KEY, JSON.stringify(next));
    }
  };

  const submitGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal || !style) {
      setError("Escolha o objetivo e o estilo da sua bio.");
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
          handle,
          activity,
          audience,
          goal,
          style,
          website,
        }),
      });
      const json = await res.json();

      if (res.status === 402 && json.limitReached) {
        setNextPrice(json.nextPrice ?? DEFAULT_PRICE);
        setStep("paywall");
        return;
      }
      if (!res.ok)
        throw new Error(json.error || "Não foi possível gerar sua bio.");

      rememberToken(json.token);

      if (json.status === "unlocked") {
        router.push(`/ferramentas/bio-instagram/resultado/${json.token}`);
        return;
      }

      setPreviewLines(json.previewLines ?? []);
      setStep("preview");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao gerar sua bio.");
    } finally {
      setLoading(false);
    }
  };

  const finalizeCredits = async (paymentId: string) => {
    try {
      await fetch("/api/public/ferramentas/bio-instagram/creditos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visitorToken,
          paymentId,
          contactName,
          contactEmail,
          contactWhatsapp,
          consent,
        }),
      });
    } catch {
      // O desbloqueio já aconteceu no Mercado Pago; um erro aqui só afeta
      // o registro do lead, não o acesso às bios.
    }
    setStep("credited");
  };

  const handleCheckoutResult = (result: CheckoutResult) => {
    setCheckoutResult(result);
    if (result.ok && result.status === "approved" && result.id) {
      void finalizeCredits(result.id);
    }
  };

  const backToForm = () => {
    setStep("form");
    setPreviewLines([]);
    setCheckoutStarted(false);
    setCheckoutResult(null);
  };

  if (step === "credited") {
    return (
      <div className="rounded-2xl border border-navy-200 bg-white p-6 text-center shadow-xl sm:p-8">
        <p className="text-lg font-bold text-emerald-600">
          Pagamento aprovado! 🎉
        </p>
        <p className="mt-2 text-sm text-navy-800/70">
          Suas bios grátis já estão liberadas e você ganhou mais 3 gerações.
        </p>
        <div className="mt-5 space-y-2">
          {genTokens.map((t, i) => (
            <a
              key={t}
              href={`/ferramentas/bio-instagram/resultado/${t}`}
              className="block rounded-lg border border-navy-200 px-4 py-2 text-sm font-medium text-navy-900 hover:bg-navy-950/[0.03]"
            >
              Ver bio #{i + 1}
            </a>
          ))}
        </div>
        <button
          type="button"
          onClick={backToForm}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-3 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.02]"
        >
          Gerar mais uma bio
        </button>
      </div>
    );
  }

  if (step === "paywall") {
    return (
      <div className="rounded-2xl border border-navy-200 bg-white p-6 shadow-xl sm:p-8">
        <p className="text-sm font-semibold text-orange-600">
          Você já usou suas 3 gerações grátis 🎉
        </p>
        <h3 className="mt-2 text-lg font-bold text-navy-900">
          Desbloqueie tudo e ganhe mais 3 gerações
        </h3>
        <p className="mt-1 text-sm text-navy-800/70">
          Libere as bios completas das suas 3 gerações grátis e ganhe mais 3
          créditos por apenas <strong>{brl(nextPrice)}</strong>.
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
                placeholder="(54) 9 9999-9999"
                value={contactWhatsapp}
                onChange={(e) => setContactWhatsapp(e.target.value)}
              />
            </div>
            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-navy-800/70">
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
              <span className="text-sm text-navy-800/70">
                Pacote de +3 créditos
              </span>
              <span className="text-lg font-bold text-navy-900">
                {brl(nextPrice)}
              </span>
            </div>

            <button
              type="button"
              disabled={!contactEmail}
              onClick={() => setCheckoutStarted(true)}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-3 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.02] disabled:opacity-60"
            >
              Continuar para pagamento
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
                    void finalizeCredits(checkoutResult.id);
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
                amount={nextPrice}
                description="Gerador de Bio Instagram — pacote de créditos"
                reference={visitorToken}
                space="marketing"
                payerEmail={contactEmail}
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
                      void finalizeCredits(checkoutResult.id);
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

  if (step === "preview") {
    return (
      <div className="rounded-2xl border border-navy-200 bg-white p-6 shadow-xl sm:p-8">
        <p className="text-sm font-semibold text-emerald-600">
          Sua bio está pronta! 🎉
        </p>
        <div className="mt-3 space-y-1.5 rounded-lg bg-navy-950/[0.03] p-4">
          {previewLines.map((line, i) => (
            <p key={i} className="text-sm text-navy-900">
              {line}
            </p>
          ))}
          <p className="flex items-center gap-1.5 pt-1 text-sm font-medium text-navy-800/50">
            <Lock className="h-3.5 w-3.5" />
            Desbloqueie para visualizar a bio completa
          </p>
        </div>

        <p className="mt-5 text-center text-xs text-navy-800/50">
          Prévia grátis {Math.min(genTokens.length, 3)}/3
        </p>
        <button
          type="button"
          onClick={backToForm}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-3 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.02]"
        >
          Gerar outra bio
        </button>
        <p className="mt-2 text-center text-xs text-navy-800/50">
          Ao esgotar as gerações grátis, você desbloqueia todas de uma vez.
        </p>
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
            Gerando sua bio...
          </>
        ) : (
          <>
            <Sparkles className="h-4 w-4" />
            Gerar minha bio com IA
          </>
        )}
      </button>
      <p className="mt-3 text-center text-xs text-navy-800/50">
        3 gerações grátis, sem cadastro.
      </p>
    </form>
  );
}
