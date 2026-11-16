"use client";

import { useState } from "react";
import {
  Search,
  Loader2,
  Check,
  X,
  AlertTriangle,
  MessageCircle,
  RotateCcw,
} from "lucide-react";
import { PLATAFORMA } from "@website/content/plataforma";
import type {
  DiagnosticResult,
  CheckStatus,
} from "@backend/lib/diagnostico/types";
import { maskPhone } from "@backend/lib/shared/masks";
import { trackFbqEvent, trackGaLead } from "@backend/lib/tracking";
import { MetaContactLink } from "@website/components/shared/MetaContactLink";

const inputCls =
  "w-full rounded-lg border border-navy-200 bg-white px-3 py-2.5 text-sm text-navy-900 placeholder:text-navy-400 focus:border-orange-400 focus:outline-none focus:ring-1 focus:ring-orange-400/40 dark:border-white/10 dark:bg-navy-950/60 dark:text-white dark:placeholder:text-navy-100/30";
const labelCls =
  "mb-1 block text-xs font-medium text-navy-800/80 dark:text-navy-100/60";

function ringColor(score: number, reachable: boolean): string {
  if (!reachable) return "#f87171";
  if (score >= 80) return "#34d399";
  if (score >= 60) return "#22d3ee";
  if (score >= 40) return "#fbbf24";
  return "#f87171";
}

function ScoreRing({
  score,
  reachable,
}: {
  score: number;
  reachable: boolean;
}) {
  const r = 52;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - score / 100);
  const color = ringColor(score, reachable);
  return (
    <div className="relative h-32 w-32 shrink-0">
      <svg viewBox="0 0 120 120" className="h-32 w-32 -rotate-90">
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          strokeWidth="10"
          className="stroke-navy-200 dark:stroke-white/10"
        />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          strokeWidth="10"
          stroke={color}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 0.8s ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-extrabold text-navy-900 dark:text-white">
          {reachable ? score : "—"}
        </span>
        <span className="text-[10px] uppercase tracking-wider text-navy-800/50 dark:text-navy-100/40">
          / 100
        </span>
      </div>
    </div>
  );
}

const STATUS_ICON: Record<CheckStatus, typeof Check> = {
  pass: Check,
  warn: AlertTriangle,
  fail: X,
};
const STATUS_COLOR: Record<CheckStatus, string> = {
  pass: "text-emerald-500",
  warn: "text-amber-500",
  fail: "text-red-500",
};

export function DiagnosticoClient() {
  const [site, setSite] = useState("");
  const [nome, setNome] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [email, setEmail] = useState("");
  const [fax, setFax] = useState(""); // honeypot
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DiagnosticResult | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const eventId = crypto.randomUUID();
    try {
      const res = await fetch("/api/public/diagnostico", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          site,
          nome,
          whatsapp,
          email,
          fax,
          consent,
          eventId,
          pageUrl: window.location.href,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Não foi possível analisar.");
      trackFbqEvent(
        "Lead",
        { content_name: "diagnostico" },
        json.eventId ?? eventId,
      );
      trackGaLead("diagnostico", { dedupKey: json.eventId ?? eventId });
      setResult(json.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao analisar o site.");
    } finally {
      setLoading(false);
    }
  };

  const reset = () => {
    setResult(null);
    setError(null);
  };

  if (result) {
    const waMsg = encodeURIComponent(
      `Olá! Fiz o diagnóstico do meu site (${result.url}) e tirei nota ${result.score}/100. Quero ajuda para melhorar.`,
    );
    return (
      <div className="mx-auto max-w-2xl">
        <div className="rounded-2xl border border-navy-200 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-navy-900 sm:p-8">
          <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
            <ScoreRing score={result.score} reachable={result.reachable} />
            <div className="text-center sm:text-left">
              <p className="text-xs font-semibold uppercase tracking-wider text-orange-500">
                Diagnóstico de {result.url}
              </p>
              <p className="mt-1 text-lg font-bold text-navy-900 dark:text-white">
                {result.summary}
              </p>
              {result.responseMs != null && (
                <p className="mt-1 text-sm text-navy-800/60 dark:text-navy-100/50">
                  Tempo de resposta: {result.responseMs} ms
                </p>
              )}
            </div>
          </div>

          <ul className="mt-6 space-y-2.5">
            {result.checks.map((c) => {
              const Icon = STATUS_ICON[c.status];
              return (
                <li key={c.id} className="flex items-start gap-3">
                  <Icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${STATUS_COLOR[c.status]}`}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-navy-900 dark:text-white">
                      {c.label}
                    </p>
                    <p className="text-xs text-navy-800/60 dark:text-navy-100/50">
                      {c.detail}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="mt-7 rounded-xl bg-gradient-to-r from-orange-500/10 to-orange-400/10 p-4 text-center">
            <p className="text-sm font-medium text-navy-900 dark:text-white">
              Quer ajuda para subir essa nota e atrair mais clientes?
            </p>
            <MetaContactLink
              source="diagnostico_result"
              href={`https://wa.me/${PLATAFORMA.whatsapp}?text=${waMsg}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
            >
              <MessageCircle className="h-4 w-4" />
              Falar com um especialista
            </MetaContactLink>
          </div>
        </div>

        <button
          type="button"
          onClick={reset}
          className="mx-auto mt-4 flex items-center gap-1.5 text-sm font-medium text-navy-800/60 transition-colors hover:text-navy-900 dark:text-navy-100/50 dark:hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Analisar outro site
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={submit}
      className="mx-auto max-w-xl rounded-2xl border border-navy-200 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-navy-900 sm:p-8"
    >
      <div className="mb-4">
        <label className={labelCls} htmlFor="site">
          Endereço do seu site *
        </label>
        <input
          id="site"
          className={inputCls}
          placeholder="suaempresa.com.br"
          value={site}
          onChange={(e) => setSite(e.target.value)}
          required
        />
      </div>

      <div className="mb-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="nome">
            Seu nome *
          </label>
          <input
            id="nome"
            className={inputCls}
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            required
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="whatsapp">
            WhatsApp *
          </label>
          <input
            id="whatsapp"
            className={inputCls}
            placeholder="(54) 99999-9999"
            value={whatsapp}
            onChange={(e) => setWhatsapp(maskPhone(e.target.value))}
            required
          />
        </div>
      </div>

      <div className="mb-4">
        <label className={labelCls} htmlFor="email">
          E-mail (opcional)
        </label>
        <input
          id="email"
          type="email"
          className={inputCls}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>

      {/* honeypot anti-bot — escondido */}
      <input
        type="text"
        tabIndex={-1}
        autoComplete="off"
        value={fax}
        onChange={(e) => setFax(e.target.value)}
        className="hidden"
        aria-hidden="true"
      />

      {/* Consentimento LGPD — obrigatório */}
      <label className="mb-4 flex cursor-pointer items-start gap-2.5 text-xs text-navy-800/80 dark:text-navy-100/60">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-orange-500"
        />
        <span>
          Autorizo o contato da LeadForge Digital pelos dados informados e o uso
          deles para esta finalidade, conforme a{" "}
          <a
            href="/politicas/privacidade"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-orange-500 underline hover:text-orange-400"
          >
            Política de Privacidade
          </a>
          .
        </span>
      </label>

      {error && (
        <p className="mb-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={loading || !consent}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-3 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.02] disabled:opacity-60"
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Analisando seu site...
          </>
        ) : (
          <>
            <Search className="h-4 w-4" />
            Analisar gratuitamente
          </>
        )}
      </button>
      <p className="mt-3 text-center text-xs text-navy-800/50 dark:text-navy-100/40">
        Análise instantânea e sem compromisso.
      </p>
    </form>
  );
}
