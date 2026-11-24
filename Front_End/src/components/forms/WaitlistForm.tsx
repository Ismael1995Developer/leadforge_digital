"use client";

import { useEffect, useState } from "react";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import type { PublicWaitlistDTO } from "@backend/lib/saas-waitlist/repository";

type Mode = "subscribe" | "unsubscribe";

const field =
  "h-11 w-full rounded-lg border border-input bg-background px-3 text-sm";

/**
 * Formulário PÚBLICO da lista de espera (Feature-055.2), de inscrição e de
 * descadastro. Pede só nome, e-mail e um interesse; o aceite mostra a
 * finalidade e o texto exatos que o servidor guardará. A resposta de sucesso é
 * a mesma para e-mail novo e repetido (o servidor não revela quem já entrou).
 */
export function WaitlistForm({
  slug,
  list,
  mode = "subscribe",
}: {
  slug: string;
  list: PublicWaitlistDTO;
  mode?: Mode;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [interest, setInterest] = useState("");
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState("");
  const [token, setToken] = useState("");
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">(
    "idle",
  );
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetch("/api/turnstile")
      .then((r) => (r.ok ? r.json() : { siteKey: null }))
      .then((j) => setSiteKey(j.siteKey ?? null))
      .catch(() => setSiteKey(null));
  }, []);

  const unsub = mode === "unsubscribe";
  const ready = unsub
    ? email.trim().length > 3
    : name.trim().length >= 2 && email.trim().length > 3 && consent;
  const needsToken = Boolean(siteKey) && !token;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || needsToken || state === "sending") return;
    setState("sending");
    setMessage("");
    try {
      const res = await fetch(
        `/api/public/saas/lista-espera/${slug}${unsub ? "/descadastro" : ""}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            unsub
              ? { email, turnstileToken: token || undefined, website }
              : {
                  name,
                  email,
                  ...(interest ? { interest } : {}),
                  consent: true,
                  consentVersion: list.consentVersion,
                  turnstileToken: token || undefined,
                  website,
                },
          ),
        },
      );
      if (res.ok) {
        setState("done");
        return;
      }
      const j = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      setMessage(j?.error ?? "Não foi possível enviar agora.");
      setState("error");
      setToken("");
      setResetKey((k) => k + 1);
    } catch {
      setMessage("Não foi possível conectar. Verifique a internet.");
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <p role="status" className="rounded-lg border border-border p-4">
        {unsub
          ? "Pronto. Se este e-mail estava na lista, ele foi removido."
          : "Recebemos o seu pedido. Avisaremos você sobre o lançamento."}
      </p>
    );
  }

  if (!unsub && !list.open) {
    return (
      <p role="status" className="rounded-lg border border-border p-4">
        Esta lista não está recebendo inscrições agora.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {!unsub && (
        <div className="space-y-1">
          <label htmlFor="wl-name" className="text-sm font-medium">
            Nome
          </label>
          <input
            id="wl-name"
            className={field}
            autoComplete="name"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
      )}
      <div className="space-y-1">
        <label htmlFor="wl-email" className="text-sm font-medium">
          E-mail
        </label>
        <input
          id="wl-email"
          type="email"
          className={field}
          autoComplete="email"
          maxLength={200}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      {!unsub && list.interests.length > 0 && (
        <div className="space-y-1">
          <label htmlFor="wl-interest" className="text-sm font-medium">
            Seu maior interesse (opcional)
          </label>
          <select
            id="wl-interest"
            className={field}
            value={interest}
            onChange={(e) => setInterest(e.target.value)}
          >
            <option value="">Prefiro não informar</option>
            {list.interests.map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Honeypot: fora da tela e do teclado; humano não preenche. */}
      <div
        aria-hidden="true"
        className="absolute -left-[9999px] h-0 w-0 overflow-hidden"
      >
        <label htmlFor="wl-website">Não preencha este campo</label>
        <input
          id="wl-website"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      {!unsub && (
        <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <p>
            <span className="font-medium">Para que usaremos seus dados: </span>
            {list.purpose}
          </p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            <span>{list.consentText}</span>
          </label>
        </div>
      )}

      {siteKey && (
        <TurnstileWidget
          siteKey={siteKey}
          onToken={setToken}
          resetKey={resetKey}
          theme="auto"
        />
      )}

      {state === "error" && (
        <p role="alert" className="text-sm text-red-600">
          {message}
        </p>
      )}

      <button
        type="submit"
        disabled={!ready || needsToken || state === "sending"}
        className="h-11 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
      >
        {state === "sending"
          ? "Enviando…"
          : unsub
            ? "Remover meu e-mail"
            : list.ctaLabel}
      </button>
    </form>
  );
}
