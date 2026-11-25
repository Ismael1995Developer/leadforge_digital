"use client";

import {
  checkoutInfoLine,
  dialogSubmitLabel,
} from "@backend/lib/sitePackages/cta";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X, Loader2, CheckCircle2, Send } from "lucide-react";
import { maskPhone, maskCpfCnpj } from "@backend/lib/shared/masks";
import { isValidCpfCnpj } from "@backend/lib/shared/documento";
import {
  buildCheckoutUrl,
  getMetaAttribution,
  trackFbqEvent,
  trackGaLead,
} from "@backend/lib/tracking";
import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";

type PersonType = "PF" | "PJ";

interface FormState {
  nome: string;
  whatsapp: string;
  email: string;
  personType: PersonType | "";
  cpfCnpj: string;
  /** Honeypot. */
  website: string;
}

const EMPTY: FormState = {
  nome: "",
  whatsapp: "",
  email: "",
  personType: "",
  cpfCnpj: "",
  website: "",
};

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

/** Lê os UTMs da URL atual, se houver — capturados uma vez na abertura do
 *  formulário (não muda durante a navegação na mesma sessão de página). */
function readTrackingAttribution(): Record<string, string | undefined> {
  if (typeof window === "undefined") return {};
  const attribution = getMetaAttribution();
  return {
    fbc: attribution.fbc,
    fbp: attribution.fbp,
    utmSource: attribution.utm_source,
    utmMedium: attribution.utm_medium,
    utmCampaign: attribution.utm_campaign,
    utmContent: attribution.utm_content,
    utmTerm: attribution.utm_term,
  };
}

const inputCls =
  "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-orange-400 focus:outline-none focus:ring-2 focus:ring-orange-400/30";

function Field({
  label,
  children,
  required,
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-gray-600">
        {label}
        {required && <span className="ml-0.5 text-orange-500">*</span>}
      </span>
      {children}
    </label>
  );
}

/**
 * Formulário de captura antes do checkout/trial de um pacote público
 * (Combos Site). Mesmo padrão visual/UX do LeadDialog genérico, mas com
 * CPF/CNPJ opcional e ramificação pós-envio pelo
 * ctaType do pacote: TRIAL redireciona pro link já existente do botão;
 * MERCADO_PAGO leva pro checkout interno; PROPOSAL só confirma o recebimento.
 */
export function SitePackageLeadDialog({
  isOpen,
  onClose,
  pkg,
  origin,
}: {
  isOpen: boolean;
  onClose: () => void;
  pkg: PublicSitePackageDTO | null;
  origin: string;
}) {
  const router = useRouter();
  const [data, setData] = useState<FormState>(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"proposal" | "redirecting" | null>(null);
  const eventIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      const t = setTimeout(() => {
        setData(EMPTY);
        setError(null);
        setDone(null);
        eventIdRef.current = null;
      }, 200);
      return () => clearTimeout(t);
    }
  }, [isOpen]);

  if (!isOpen || !pkg) return null;

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setData((d) => ({ ...d, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || !pkg) return;

    if (!data.personType) {
      setError("Selecione Pessoa Física ou Pessoa Jurídica.");
      return;
    }

    // CPF/CNPJ é opcional; quando preenchido, o documento ainda precisa ser
    // válido para o tipo de pessoa escolhido.
    if (data.cpfCnpj.trim() && !isValidCpfCnpj(data.cpfCnpj, data.personType)) {
      setError(data.personType === "PJ" ? "CNPJ inválido." : "CPF inválido.");
      return;
    }

    setSubmitting(true);
    setError(null);
    // Mantém o mesmo id se a resposta se perder e o visitante tentar de novo:
    // a Meta consegue deduplicar também o retry do mesmo envio.
    const eventId = eventIdRef.current ?? crypto.randomUUID();
    eventIdRef.current = eventId;
    try {
      const res = await fetch("/api/public/site-packages/lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sitePackageId: pkg.id,
          nome: data.nome,
          whatsapp: data.whatsapp,
          email: data.email,
          personType: data.personType,
          cpfCnpj: data.cpfCnpj,
          website: data.website,
          eventId,
          pageUrl: window.location.href,
          ...readTrackingAttribution(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          json?.error ?? "Não foi possível enviar agora. Tente novamente.",
        );
        return;
      }
      trackFbqEvent(
        "Lead",
        { content_name: "site_package_lead", cta_type: json.ctaType, origin },
        json.eventId ?? eventId,
      );
      trackGaLead("site_package_lead", {
        dedupKey: json.eventId ?? eventId,
        extra: { cta_origin: origin },
      });
      if (json.checkoutEventId) {
        trackFbqEvent(
          "InitiateCheckout",
          {
            content_name: json.contentName ?? pkg.name,
            content_ids: [json.contentId ?? pkg.id],
            content_type: "product",
            value: json.value ?? pkg.price ?? 0,
            currency: json.currency ?? "BRL",
          },
          json.checkoutEventId,
        );
      }
      if (json.startTrialEventId) {
        const trialValue = Number(json.value ?? pkg.price);
        trackFbqEvent(
          "StartTrial",
          {
            content_name: json.contentName ?? pkg.name,
            content_ids: [json.contentId ?? pkg.id],
            content_type: "product",
            ...(Number.isFinite(trialValue) && trialValue > 0
              ? { value: trialValue, currency: json.currency ?? "BRL" }
              : {}),
          },
          json.startTrialEventId,
        );
      }

      if (json.ctaType === "MERCADO_PAGO" && json.checkoutUrl) {
        setDone("redirecting");
        router.push(json.checkoutUrl);
        return;
      }
      if (json.ctaType === "MERCADO_PAGO" && json.clientId) {
        setDone("redirecting");
        router.push(`/pagamento/pacote/${pkg.id}?c=${json.clientId}`);
        return;
      }
      if (
        (json.ctaType === "TRIAL" || json.ctaType === "CUSTOM_URL") &&
        json.redirectUrl
      ) {
        setDone("redirecting");
        window.location.href = buildCheckoutUrl(json.redirectUrl);
        return;
      }
      setDone("proposal");
    } catch {
      setError("Erro de rede. Verifique sua conexão e tente de novo.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-navy-950/70 px-4 py-6 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="site-package-lead-title"
    >
      <div
        className="relative w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar"
          className="absolute right-3 top-3 rounded-full p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="bg-gradient-to-r from-orange-500 to-orange-400 px-6 py-5 text-white">
          <h2 id="site-package-lead-title" className="text-xl font-bold">
            {pkg.name}
          </h2>
          <p className="mt-1 text-sm text-white/90">
            {pkg.price != null
              ? `${brl.format(pkg.price)}${pkg.priceNote ? ` · ${pkg.priceNote}` : ""}`
              : "Vamos entrar em contato com os próximos passos."}
          </p>
        </div>

        {done ? (
          <div className="px-6 py-8 text-center">
            {done === "redirecting" ? (
              <>
                <Loader2 className="mx-auto h-12 w-12 animate-spin text-orange-500" />
                <h3 className="mt-3 text-lg font-semibold text-gray-900">
                  Tudo certo! Redirecionando...
                </h3>
              </>
            ) : (
              <>
                <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
                <h3 className="mt-3 text-lg font-semibold text-gray-900">
                  Recebemos sua solicitação!
                </h3>
                <p className="mt-1 text-sm text-gray-600">
                  Em breve entraremos em contato pelo WhatsApp ou e-mail
                  informado.
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="mt-5 inline-flex items-center justify-center rounded-lg bg-orange-500 px-5 py-2 text-sm font-semibold text-white hover:bg-orange-600"
                >
                  Fechar
                </button>
              </>
            )}
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3 px-6 py-5">
            <Field label="Nome completo" required>
              <input
                value={data.nome}
                onChange={(e) => set("nome", e.target.value)}
                placeholder="Como você se chama?"
                required
                maxLength={120}
                className={inputCls}
              />
            </Field>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="WhatsApp" required>
                <input
                  value={data.whatsapp}
                  onChange={(e) => set("whatsapp", maskPhone(e.target.value))}
                  placeholder="(54) 99999-9999"
                  required
                  maxLength={20}
                  inputMode="tel"
                  className={inputCls}
                />
              </Field>
              <Field label="E-mail" required>
                <input
                  type="email"
                  value={data.email}
                  onChange={(e) => set("email", e.target.value)}
                  placeholder="voce@email.com"
                  required
                  maxLength={160}
                  className={inputCls}
                />
              </Field>
            </div>

            <fieldset className="block">
              <legend className="mb-1 block text-xs font-medium text-gray-600">
                Você é<span className="ml-0.5 text-orange-500">*</span>
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {(["PF", "PJ"] as PersonType[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={data.personType === p}
                    onClick={() => {
                      set("personType", p);
                      set("cpfCnpj", maskCpfCnpj(data.cpfCnpj, p));
                    }}
                    className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                      data.personType === p
                        ? "border-orange-400 bg-orange-50 text-orange-700"
                        : "border-gray-200 bg-white text-gray-700 hover:border-gray-300"
                    }`}
                  >
                    {p === "PF" ? "Pessoa Física" : "Pessoa Jurídica"}
                  </button>
                ))}
              </div>
            </fieldset>

            {data.personType && (
              <Field
                label={
                  data.personType === "PJ"
                    ? "CNPJ (opcional)"
                    : "CPF (opcional)"
                }
              >
                <input
                  value={data.cpfCnpj}
                  onChange={(e) =>
                    set(
                      "cpfCnpj",
                      maskCpfCnpj(e.target.value, data.personType || undefined),
                    )
                  }
                  placeholder={
                    data.personType === "PJ"
                      ? "00.000.000/0000-00"
                      : "000.000.000-00"
                  }
                  inputMode="numeric"
                  maxLength={20}
                  className={inputCls}
                />
              </Field>
            )}

            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={data.website}
              onChange={(e) => set("website", e.target.value)}
              className="hidden"
              aria-hidden="true"
            />

            {error && (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}

            {checkoutInfoLine(pkg) && (
              <p className="text-center text-xs text-gray-500">
                {checkoutInfoLine(pkg)}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-transform hover:scale-[1.01] disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {dialogSubmitLabel(pkg)}
            </button>

            <p className="text-center text-[11px] text-gray-400">
              Ao enviar, você concorda em ser contatado por nossa equipe.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
