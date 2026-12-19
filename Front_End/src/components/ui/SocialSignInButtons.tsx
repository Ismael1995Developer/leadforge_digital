"use client";

/**
 * Feature-076.7 — botões "Continuar com o Google" / "Entrar com a Microsoft".
 *
 * Só recebe os provedores LIGADOS, lidos no servidor (`publicSocialProviders`):
 * provedor desligado não vira botão. O clique chama o `iniciar` (vínculo do
 * navegador, e o contexto do cadastro quando é cadastro) e só então segue
 * para o provedor pelo Auth.js. Quem decide login, cadastro ou recusa é o
 * servidor na volta; aqui não há regra de segurança.
 *
 * Marca: o "G" e os quatro quadrados oficiais, sobre fundo claro, com os
 * textos oficiais em português. Ícones em SVG inline (sem script de
 * terceiros). Acessibilidade: `button` nativo, nome acessível, foco visível,
 * 44 px de altura, `aria-busy` enquanto abre, erro em `role="alert"`.
 */

import { useEffect, useRef, useState } from "react";
import { signIn } from "next-auth/react";
import { Loader2 } from "lucide-react";

import type {
  PublicSocialProvider,
  SocialProviderKey,
} from "@backend/lib/auth/social/providers";

export type SocialStartRequest =
  | { next?: string | null }
  | { cadastro: { produto: string; intencao: "teste" } };

const COPY: Record<
  SocialProviderKey,
  { action: string; opening: string; failure: string }
> = {
  google: {
    action: "Continuar com o Google",
    opening: "Abrindo o Google…",
    failure: "Não foi possível abrir o Google agora.",
  },
  microsoft: {
    action: "Entrar com a Microsoft",
    opening: "Abrindo a Microsoft…",
    failure: "Não foi possível abrir a Microsoft agora.",
  },
};

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="h-5 w-5 shrink-0">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function MicrosoftMark() {
  return (
    <svg viewBox="0 0 21 21" aria-hidden="true" className="h-5 w-5 shrink-0">
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}

const MARK: Record<SocialProviderKey, () => React.JSX.Element> = {
  google: GoogleMark,
  microsoft: MicrosoftMark,
};

// Cores das diretrizes de marca (botão claro de cada provedor).
const BUTTON: Record<SocialProviderKey, string> = {
  google: "border-[#747775] text-[#1F1F1F]",
  microsoft: "border-[#8C8C8C] text-[#5E5E5E]",
};

export function SocialSignInButtons({
  providers,
  request,
  variant = "dark",
  divider = "ou com e-mail",
  autoStart = null,
}: {
  /** Provedores ligados, do servidor. Vazio: nada é renderizado. */
  providers: readonly PublicSocialProvider[];
  /** Corpo do `iniciar` além do provedor: destino do login ou o cadastro. */
  request: SocialStartRequest;
  /** Fundo da página: só muda o divisor e a mensagem de erro. */
  variant?: "dark" | "light";
  /** Texto do divisor abaixo dos botões; `null` tira o divisor. */
  divider?: string | null;
  /**
   * Feature-076.8: começa este provedor ao abrir a página (a pessoa já
   * escolheu o Google no LegisPro). Só se ele estiver na lista; uma vez.
   */
  autoStart?: SocialProviderKey | null;
}) {
  const [busy, setBusy] = useState<SocialProviderKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Voltar do provedor pelo "Voltar" do navegador (página do cache) não pode
  // deixar o botão preso em "Abrindo…".
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(null);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const start = async (provider: SocialProviderKey) => {
    setBusy(provider);
    setError(null);
    const fail = (message?: string) => {
      setError(
        message ??
          `${COPY[provider].failure} Tente de novo ou use e-mail e senha.`,
      );
      setBusy(null);
    };
    try {
      const body: Record<string, unknown> = { provider };
      if ("cadastro" in request) body.cadastro = request.cadastro;
      else if (request.next) body.next = request.next;
      const res = await fetch("/api/auth/social/iniciar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as {
        authjsId?: string;
        error?: string;
      };
      if (!res.ok || !json.authjsId) {
        // Só o limite tem texto próprio; o resto é genérico (sem detalhe).
        return fail(res.status === 429 ? json.error : undefined);
      }
      await signIn(json.authjsId, {
        redirectTo:
          "cadastro" in request ? "/cadastro/social" : "/login/social",
      });
    } catch {
      fail();
    }
  };

  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current) return;
    if (!providers.some((p) => p.key === autoStart)) return;
    autoStarted.current = true;
    // Tira o `via` do endereço antes de sair: o "Voltar" do provedor não
    // reabre o Google sozinho.
    const url = new URL(window.location.href);
    url.searchParams.delete("via");
    window.history.replaceState(window.history.state, "", url);
    void start(autoStart);
    // `start` muda a cada render; o efeito roda uma vez por página.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, providers]);

  if (providers.length === 0) return null;

  const muted = variant === "dark" ? "text-navy-100/60" : "text-zinc-500";
  const line = variant === "dark" ? "bg-white/10" : "bg-zinc-200";

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {providers.map((p) => {
          const Mark = MARK[p.key];
          const opening = busy === p.key;
          return (
            <button
              key={p.key}
              type="button"
              onClick={() => void start(p.key)}
              disabled={busy !== null}
              aria-busy={opening}
              className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border bg-white px-3 py-2.5 text-[13px] font-medium sm:gap-3 sm:px-4 sm:text-sm transition-colors hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70 ${
                variant === "dark"
                  ? "focus-visible:ring-offset-navy-950"
                  : "focus-visible:ring-offset-white"
              } ${BUTTON[p.key]}`}
            >
              {opening ? (
                <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />
              ) : (
                <Mark />
              )}
              <span>{opening ? COPY[p.key].opening : COPY[p.key].action}</span>
            </button>
          );
        })}
      </div>
      {error ? (
        <p
          role="alert"
          className={
            variant === "dark"
              ? "rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300"
              : "rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
          }
        >
          {error}
        </p>
      ) : null}
      {divider ? (
        <div className="flex items-center gap-3" aria-hidden="true">
          <span className={`h-px flex-1 ${line}`} />
          <span className={`text-xs ${muted}`}>{divider}</span>
          <span className={`h-px flex-1 ${line}`} />
        </div>
      ) : null}
    </div>
  );
}
