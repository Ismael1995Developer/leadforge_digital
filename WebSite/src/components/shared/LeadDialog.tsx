"use client";

import { useEffect, useRef, useState } from "react";
import { X, Loader2, CheckCircle2, Send } from "lucide-react";
import { maskPhone } from "@backend/lib/shared/masks";
import { trackFbqEvent, trackGaLead } from "@backend/lib/tracking";
import { useModalFocus } from "./useModalFocus";

type PersonType = "PF" | "CNPJ";

interface FormState {
  nome: string;
  whatsapp: string;
  email: string;
  personType: PersonType;
  description: string;
  /** Honeypot. */
  website: string;
}

const EMPTY: FormState = {
  nome: "",
  whatsapp: "",
  email: "",
  personType: "PF",
  description: "",
  website: "",
};

/**
 * Popup simples para "Solicitar diagnóstico" / "Solicitar proposta".
 * Coleta nome, WhatsApp, e-mail, PF/CNPJ e descrição e envia para
 * /api/public/leads (que registra no CRM do espaço marketing).
 */
export function LeadDialog({
  isOpen,
  onClose,
  origin,
}: {
  isOpen: boolean;
  onClose: () => void;
  origin: string;
}) {
  const [data, setData] = useState<FormState>(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  // Foco entra no diálogo, fica preso nele e volta a quem abriu ao fechar.
  useModalFocus(isOpen, panelRef, done);

  // Fecha com ESC e bloqueia o scroll do body quando aberto.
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

  // Reset ao fechar.
  useEffect(() => {
    if (!isOpen) {
      const t = setTimeout(() => {
        setData(EMPTY);
        setError(null);
        setDone(false);
      }, 200);
      return () => clearTimeout(t);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setData((d) => ({ ...d, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const eventId = crypto.randomUUID();
    try {
      const res = await fetch("/api/public/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...data,
          origin,
          eventId,
          pageUrl: window.location.href,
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
        { content_name: "lead_dialog", origin },
        json.eventId ?? eventId,
      );
      trackGaLead("lead_dialog", {
        dedupKey: json.eventId ?? eventId,
        extra: { cta_origin: origin },
      });
      setDone(true);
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
      aria-labelledby="lead-dialog-title"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="relative w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl focus:outline-none"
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

        {/* Cabeçalho */}
        <div className="bg-gradient-to-r from-orange-500 to-orange-400 px-6 py-5 text-white">
          <h2 id="lead-dialog-title" className="text-xl font-bold">
            Conversar com a equipe
          </h2>
          <p className="mt-1 text-sm text-white/90">
            Conte rapidamente sobre o seu negócio. Uma pessoa da equipe responde
            em até 24h.
          </p>
        </div>

        {done ? (
          <div className="px-6 py-8 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
            <h3 className="mt-3 text-lg font-semibold text-gray-900">
              Recebemos sua solicitação!
            </h3>
            <p className="mt-1 text-sm text-gray-600">
              Em breve entraremos em contato pelo WhatsApp ou e-mail informado.
            </p>
            <button
              type="button"
              data-autofocus
              onClick={onClose}
              className="mt-5 inline-flex items-center justify-center rounded-lg bg-orange-500 px-5 py-2 text-sm font-semibold text-white hover:bg-orange-600"
            >
              Fechar
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3 px-6 py-5">
            <Field label="Nome completo" required>
              <input
                data-autofocus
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

            <Field label="Você é" required>
              <div className="grid grid-cols-2 gap-2">
                {(["PF", "CNPJ"] as PersonType[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => set("personType", p)}
                    aria-pressed={data.personType === p}
                    className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                      data.personType === p
                        ? "border-orange-400 bg-orange-50 text-orange-800"
                        : "border-gray-200 bg-white text-gray-700 hover:border-gray-300"
                    }`}
                  >
                    {p === "PF" ? "Pessoa Física" : "CNPJ (empresa)"}
                  </button>
                ))}
              </div>
            </Field>

            <Field label="Descreva o serviço que precisa" required>
              <textarea
                value={data.description}
                onChange={(e) => set("description", e.target.value)}
                placeholder="Ex.: quero anunciar no Instagram e organizar o atendimento via WhatsApp."
                required
                maxLength={2000}
                rows={4}
                className={`${inputCls} resize-y`}
              />
            </Field>

            {/* Honeypot — escondido de usuários, visível p/ bots. */}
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
              Enviar solicitação
            </button>

            <p className="text-center text-[11px] text-gray-600">
              Ao enviar, você concorda em ser contatado por nossa equipe.
            </p>
          </form>
        )}
      </div>
    </div>
  );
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
